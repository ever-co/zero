<script>
  import { conversationState } from "@ever-zero/plugin-conversation-client/svelte";
  const { store, display } = $props();
  const view = conversationState(store);
</script>

{display($view)}
