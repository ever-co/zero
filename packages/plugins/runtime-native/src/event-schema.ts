/** 059 FR-014. The cross-process test checks this schema against the Rust package. */
export const sessionEventSchema = `
-- 059 FR-014. Keep the metadata and the session revision in the same transaction.
CREATE TABLE IF NOT EXISTS zero_session_heads_v1 (
  key BLOB PRIMARY KEY, revision INTEGER NOT NULL CHECK (revision > 0),
  tail INTEGER NOT NULL DEFAULT 1 CHECK (tail > 0), expires INTEGER NOT NULL,
  turns INTEGER NOT NULL CHECK (turns BETWEEN 0 AND 100),
  phase TEXT NOT NULL CHECK (phase IN ('empty','running','waiting','completed','failed','cancelled','forgotten','closed')),
  edits INTEGER NOT NULL CHECK (edits >= 0), pruned INTEGER NOT NULL CHECK (pruned BETWEEN 0 AND turns)
) STRICT, WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS zero_session_events_v1 (
  key BLOB NOT NULL, seq INTEGER NOT NULL, revision INTEGER NOT NULL,
  kind TEXT NOT NULL, turn INTEGER CHECK (turn BETWEEN 1 AND 100),
  PRIMARY KEY (key,seq)
) STRICT, WITHOUT ROWID;

-- An older writer cannot advance an enrolled session without updating its feed first.
CREATE TRIGGER IF NOT EXISTS zero_session_fence_v1 BEFORE UPDATE ON ever_zero_agent_sessions_v1
WHEN EXISTS (SELECT 1 FROM zero_session_heads_v1 WHERE key = OLD.key AND revision <> NEW.revision)
BEGIN
  SELECT RAISE(ABORT, 'Session journal required');
END;

CREATE TRIGGER IF NOT EXISTS zero_session_open_v1 AFTER INSERT ON zero_session_heads_v1
BEGIN
  SELECT CASE WHEN NEW.revision <> 1 OR NEW.turns <> 0 OR NEW.phase <> 'empty'
    THEN RAISE(ABORT, 'Expected a new session') END;
  INSERT INTO zero_session_events_v1 VALUES (NEW.key, 1, 1, 'session.opened', NULL);
END;

CREATE TRIGGER IF NOT EXISTS zero_session_append_v1 AFTER UPDATE OF revision ON zero_session_heads_v1
BEGIN
  SELECT CASE WHEN NEW.revision <> OLD.revision + 1 OR OLD.phase = 'closed'
    OR NEW.expires <> OLD.expires
    OR (NEW.phase <> 'closed' AND (NEW.turns NOT BETWEEN OLD.turns AND OLD.turns + 1 OR NEW.pruned < OLD.pruned))
    OR (NEW.turns > OLD.turns AND (OLD.phase IN ('running','waiting') OR NEW.phase NOT IN ('running','waiting')))
    THEN RAISE(ABORT, 'Invalid session transition') END;

  INSERT INTO zero_session_events_v1 (key,seq,revision,kind,turn)
  SELECT NEW.key, OLD.tail + row_number() OVER (ORDER BY position), NEW.revision, event, ordinal
  FROM (
    SELECT 1 AS position, 'turn.accepted' AS event, NEW.turns AS ordinal WHERE NEW.turns > OLD.turns
    UNION ALL SELECT 2, 'input.requested', NEW.turns WHERE NEW.turns > OLD.turns AND NEW.phase = 'waiting'
    UNION ALL SELECT 3, 'input.closed', OLD.turns WHERE OLD.phase = 'waiting' AND NEW.phase <> 'waiting'
    UNION ALL SELECT 4, 'turn.steered', NEW.turns WHERE NEW.edits > OLD.edits AND OLD.phase = 'running'
    UNION ALL SELECT 5, 'turn.' || NEW.phase, NEW.turns WHERE OLD.phase IN ('running','waiting')
      AND NEW.phase IN ('completed','cancelled','failed')
    UNION ALL SELECT 6, 'turn.cancelled', OLD.turns WHERE OLD.phase IN ('running','waiting') AND NEW.phase = 'closed'
    UNION ALL SELECT 7, 'history.pruned', NULL WHERE NEW.pruned > OLD.pruned
    UNION ALL SELECT 8, 'session.closed', NULL WHERE NEW.phase = 'closed'
  );
  UPDATE zero_session_heads_v1 SET tail = (
    SELECT max(seq) FROM zero_session_events_v1 WHERE key = NEW.key
  ) WHERE key = NEW.key;
END;
`;
