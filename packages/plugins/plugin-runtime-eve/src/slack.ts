/** 066 FR-006. Private layout helper for the optional service's Slack renderer. */
import {
  renderInteractionControls, type SlackInteractionCard, type SlackInteractionActionsBlock,
  type SlackInteractionControlOptions,
} from "eve/channels/slack";

export type PrivateSlackCard = Pick<SlackInteractionCard, "audience" | "destination" | "interaction" | "route">;

/** Use inside interactionCard only. Callback verification and admission stay in the service. */
export function privateSlackControls(
  card: PrivateSlackCard, presentation: SlackInteractionControlOptions = {},
): SlackInteractionActionsBlock | null {
  const { interaction, audience, destination, route } = card;
  if (audience !== "private" || interaction.status !== "open" || interaction.answer ||
      !["approval", "question"].includes(interaction.request.kind)) return null;
  if (destination !== "thread" && !route) return null;
  return renderInteractionControls(interaction, { ...presentation, route });
}
