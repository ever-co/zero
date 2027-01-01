import { mount } from "./store.js";

mount((store, target, display) => {
  const render = () => { target.textContent = display(store.getSnapshot()); };
  render();
  return store.subscribe(render);
});
