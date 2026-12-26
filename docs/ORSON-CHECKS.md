# Orson Create release checks

On 26 December 2026, the local Windows build ran with the signed-in Codex CLI, Blender 4.3.2 using OptiX, FFmpeg and Edge. Each project began on the blank Create screen. The films and their source files stay in the local workspace under `.orson` and are excluded from Git.

## Exported films

| Film | Input | Output | Frames | First frame after each cut |
| --- | --- | --- | --- | --- |
| ARC headphones | Two product images and a five-second motion reference | 1280 × 720, 15 s | 360 | 96, 216 |
| Orbit desk lamp | Text only | 1080 × 1920, 3 s | 72 | 24 |
| Ridge roll-top backpack | Text only | 720 × 720, 4 s | 96 | Single shot |

All three files decoded as silent H.264 at 24 fps. Each decoded frame was compared with the corresponding source clip at 80 × 48 in grayscale. The largest mean absolute difference for a single frame was 0.21 on a 0–255 scale. Every source frame had a matching part map. This checks assembly and timing. Visual fidelity still needs human review.

## Workflow checks

- Imported two images and a video together. Five time-stamped frames were sampled from the motion reference. Also tested trimming, changing reference roles and recovering after a rejected image.
- Rendered the middle ARC shot first. Changed its direction to an overhead shot, compared versions, discarded one, kept another and restored the original. The other two shots kept their inputs and renders.
- Picked the cushion on two different frames. Changed its finish locally, then tested a shared change with the middle scene protected. Only the intended clips changed. Restored the original versions for export.
- Tested a master prompt update, draft recovery after refresh, protecting a scene, reordering, and deleting a duplicate. Closing a blank master draft preserved the accepted brief.
- Extended the first shot from four to six seconds on a copy. The edited sequence ran for 17 seconds. Checked seeking, playback across the new cut, and comparison of clips with different lengths.
- Canceled a render, restarted the server and retried it. In a second run on a copy of Ridge, canceled at frame 2 and retried while another process briefly locked the project file 70 times. All 96 frames completed and the accepted take and previous export were unchanged.
- Repeated the ARC export without rewriting the MP4. Exporting a kept draft at higher resolution after changing its scene prompt also preserved the edit and reused the completed export on a second request.

## Where to inspect the image

The ARC references came from an earlier local render. They exercised reference handling and did not establish how accurately Orson reproduces a physical product from customer photographs. Check the opening cushion for leather grain and compression, and check Ridge for the depth of the canvas folds. Both read smoother than requested. For a real campaign, review the geometry, branding and moving parts against the source product before using a final export.
