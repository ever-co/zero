import { mount as render, unmount } from "svelte";
import Answer from "./Answer.svelte";
import { mount } from "./store.js";

mount((store, target, display) => {
  const component = render(Answer, { target, props: { store, display } });
  return () => unmount(component);
});
