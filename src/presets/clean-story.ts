/** Clean (Story): no look at all. The picture goes straight to the screen, no beat zoom and no
 * buzzy static, so a story edit starts with nothing baked in. Punch looks, bursts and static
 * in live (they are recorded on the take as usual). */
import type { Preset } from "./types";

export const cleanStory: Preset = {
  id: "clean-story", name: "Clean (Story)", blurb: "No effects baked in: the pictures play clean so you can punch looks in live.", beatZoom: false, clean: true,
  create() {
    return {
      resize() { /* nothing to size */ },
      render(f) { return f.base.t; },
    };
  },
};
