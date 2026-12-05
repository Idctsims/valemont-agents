# Fit Lab: compare a fit with its Inspo

Owner, 2026-12-04: "have a inspo pick and directly compile a comparable fit
directly beside it." The owner approved these recommendations the same day:
- the phone uses a Mine / Inspo switch plus hold-to-peek;
- there is no AI match check for now;
- any Inspo image can be linked to any fit, not only the one it was built from.

## What the owner does

1. On an Inspo image's page, **Compare a fit**.
   - It opens the board with the look beside the table.
   - If the image has clothing, the table is laid out from the image's build. When there is no build yet, one is made first; this is 6.5's matching, one Sonnet call, about $0.011.
   - If it has no clothing, the table starts empty.
   - The Build page's **Open on the table** does the same.
2. **On the board:**
   - On a wide screen, the inspo and the table sit side by side at the same size.
   - On a phone, **Mine / Inspo** switches which one fills the frame, and **Hold to see the inspo** lays the inspo over the table until you let go.
   - **Export beside the inspo** saves one image with the inspo on the left and the fit on the right.
3. **After saving:**
   - The fit keeps the link, and its page shows the two side by side, with the same phone switch.
   - **Compare to an inspo** or **Change the inspo** picks any of the latest 30 Inspo images.
   - **Stop comparing** clears the link.
   - Editing a fit keeps its inspo beside the board.

## Data (db/107)

- **`fits.inspo_extraction_id`** is an Inspo image (an `extractions` row), or NULL.
  - `fits_guard` checks that it is a stored Inspo image (`scene_items`, its file kept), and real or test as the fit is.
  - The check runs only when the link is set or changed, so an old link never blocks a rename.
  - The owner may UPDATE that one column.
- **`fit_save()`** gains `p_inspo` as its last argument, default NULL.
  - A new fit takes it.
  - An edit changes the link only when one is given.
  - The 7-argument function is dropped.
- **`fit_versions` are unchanged.** The link belongs to the fit, like its name.

## Not in this

- An AI check of how close the fit is to the look. It can come later with no migration.
- Linking a fit to more than one inspo.
