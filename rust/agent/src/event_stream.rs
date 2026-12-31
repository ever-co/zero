//! Incremental SSE framing shared by independent native providers.
#[derive(Default)]
pub(crate) struct Decoder {
    started: bool,
    cr: bool,
    line: Vec<u8>,
    data: String,
}

impl Decoder {
    pub(crate) fn at_boundary(&self) -> bool {
        self.line.is_empty() && self.data.is_empty()
    }

    pub(crate) fn push<E: Copy>(
        &mut self,
        bytes: &[u8],
        invalid: E,
        event: &mut dyn FnMut(&str) -> Result<(), E>,
    ) -> Result<(), E> {
        for &byte in bytes {
            let skip = self.cr && byte == b'\n';
            self.cr = byte == b'\r';
            if skip {
                continue;
            }
            if byte != b'\r' && byte != b'\n' {
                self.line.push(byte);
                continue;
            }
            let mut line = std::str::from_utf8(&self.line).map_err(|_| invalid)?;
            if !self.started {
                line = line.strip_prefix('\u{feff}').unwrap_or(line);
                self.started = true;
            }
            if line.is_empty() {
                if !self.data.is_empty() {
                    self.data.pop();
                    event(&self.data)?;
                    self.data.clear();
                }
            } else {
                let (field, value) = line.split_once(':').unwrap_or((line, ""));
                let value = value.strip_prefix(' ').unwrap_or(value);
                match field {
                    "data" => {
                        self.data.push_str(value);
                        self.data.push('\n');
                    }
                    "event" if !matches!(value, "" | "message") => return Err(invalid),
                    _ => {}
                }
            }
            self.line.clear();
        }
        Ok(())
    }
}
