import { describe, expect, it } from "vitest";
import { isRetiredVideoLink, isVimeoLink } from "./videoLink";

describe("lecture video links", () => {
  it("recognises Vimeo links", () => {
    expect(isVimeoLink("https://vimeo.com/76979871")).toBe(true);
    expect(isVimeoLink("https://player.vimeo.com/video/76979871")).toBe(true);
    expect(isVimeoLink("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe(false);
    expect(isVimeoLink("")).toBe(false);
  });

  it("recognises Vimeo by host, like the server: any case or path; not a mere mention", () => {
    expect(isVimeoLink("https://VIMEO.com/1")).toBe(true);
    expect(isVimeoLink("https://vimeo.com/channels/staffpicks/1")).toBe(true);
    expect(isVimeoLink("https://vimeo.com/showcase/9")).toBe(true);
    expect(isVimeoLink("https://example.com/vimeo.com/1")).toBe(false);
    expect(isVimeoLink("https://notvimeo.com/1")).toBe(false);
    expect(isVimeoLink("not a url")).toBe(false);
  });

  it("refuses a new or changed Vimeo link, not an existing lecture's own stored one", () => {
    expect(isRetiredVideoLink("https://vimeo.com/1")).toBe(true);
    expect(isRetiredVideoLink("https://vimeo.com/1", "https://youtu.be/dQw4w9WgXcQ")).toBe(true);
    expect(isRetiredVideoLink("https://vimeo.com/1", "https://vimeo.com/2")).toBe(true);
    expect(isRetiredVideoLink(" https://vimeo.com/1 ", "https://vimeo.com/1")).toBe(false);
    expect(isRetiredVideoLink("https://youtu.be/dQw4w9WgXcQ")).toBe(false);
  });
});
