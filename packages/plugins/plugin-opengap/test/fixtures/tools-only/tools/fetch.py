# Bring-your-own-code sidecar (037 FR-025). Used AS-IS; never clobbered; never required to recognize
# or run the agent on the native runtime.
def run(url: str) -> str:
    return f"fetched: {url}"
