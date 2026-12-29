// Story pictures: which address a page names, and which addresses are never
// fetched. No network. Run: pnpm test:unit

import { expect, test } from "@playwright/test";

import { isPublicUrl, picWidth, previewImage, storyPic, youtubeStill } from "../src/lib/pictures/find";

const PAGE = "https://news.example.com/a/b";

test("the page's own preview picture, in any spelling", () => {
  expect(previewImage(`<meta property="og:image" content="https://cdn.example.com/a.jpg?w=1&amp;h=2">`, PAGE)).toBe("https://cdn.example.com/a.jpg?w=1&h=2");
  expect(previewImage(`<META content='/p.png' name='twitter:image'>`, PAGE)).toBe("https://news.example.com/p.png");
  expect(previewImage(`<meta name=twitter:image content=https://x.example.com/t.jpg><meta property=og:image content=https://x.example.com/o.jpg>`, PAGE)).toBe("https://x.example.com/o.jpg");
  expect(previewImage("<p>No picture</p>", PAGE)).toBeNull();
  expect(previewImage(`<meta property="og:image" content="">`, PAGE)).toBeNull();
});

test("private and odd addresses are refused", () => {
  expect(isPublicUrl("https://variety.com/2026/x")).toBe(true);
  for (const bad of ["http://127.0.0.1/", "http://169.254.169.254/latest", "http://[::1]/", "http://localhost/", "http://db.internal/", "https://a.com:8080/", "https://u:p@a.com/", "file:///etc/passwd", "data:image/png,x", "nope"]) {
    expect(isPublicUrl(bad), bad).toBe(false);
  }
  expect(previewImage(`<meta property="og:image" content="http://169.254.169.254/x.png">`, PAGE)).toBeNull();
});

test("a video's still, and the two widths", () => {
  expect(youtubeStill("https://www.youtube.com/watch?v=-E10AcydCuk")).toBe("https://i.ytimg.com/vi/-E10AcydCuk/hqdefault.jpg");
  expect(youtubeStill("https://variety.com/")).toBeNull();
  expect([picWidth("480"), picWidth("500"), picWidth("99999"), picWidth(null)]).toEqual([480, 960, 960, 480]);
  expect(storyPic(12, 960)).toBe("/api/pic/story/12?w=960");
});
