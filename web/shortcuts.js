// The text of the Canvas shortcuts dialog.
export const shortcutsMarkup = `<dl class="sb-details-list">
  <dt>Back to the map</dt><dd>Click Storyboard in the top bar, or press Escape.</dd>
  <dt>Delete a storyboard</dt><dd>On the map, swipe it left and press Delete, or keep swiping past the middle. Undo brings it back.</dd>
  <dt>Focus</dt><dd>Double-click an image to draw, add notes and move masked areas.</dd>
  <dt>Flip through</dt><dd>In Focus and 3D Focus, the arrow keys open the nearest card on that side.</dd>
  <dt>Compare</dt><dd>Select two or more cards, then double-click one of them. Drag and scroll move every picture together, and every model together.</dd>
  <dt>3D Focus</dt><dd>Click 3D · Parts to browse individual parts. Scale the selection or the whole model. Delete or Backspace removes a selected part. Save revision keeps the edited model as a new draft. 1, 3 and 7 give front, right and top views. 5 switches perspective and orthographic.</dd>
  <dt>3D review</dt><dd>Ctrl or Cmd + click toggles parts. Backspace deletes selected parts. F frames them. G, R and S move, rotate and scale them. L opens lighting. Scaling or deleting saves all current transforms into the new model. Moves and rotations alone stay as proposals. D draws, P pins a note and M marks a region. The original stays in history.</dd>
  <dt>Move around</dt><dd>Drag the background to pan. Scroll to move between phases.</dd>
  <dt>Zoom</dt><dd>Ctrl or Cmd + scroll. F fits this phase. Shift + 1 opens history.</dd>
  <dt>Select</dt><dd>Hold Ctrl, Cmd or Shift while clicking cards or dragging a selection box.</dd>
  <dt>Gates</dt><dd>Drag a gate by its name to move it. The concept stays first. × removes a gate; Undo or Gates brings it back with its work.</dd>
  <dt>Paths</dt><dd>Strings show which card was made from which. Click a card to light its path; the next Make builds from it. Every path keeps its own approvals. Up and Down go from the selected card to the next one along its string.</dd>
  <dt>Nudge</dt><dd>Shift + arrow keys move the selected cards.</dd>
  <dt>Alternate</dt><dd>Makes a changed version next to the original. Nothing is replaced.</dd>
  <dt>Field size</dt><dd>Drag the dotted line under a field to make it taller or shorter.</dd>
  <dt>Resize</dt><dd>Drag a selected corner. Hold Shift to keep proportions.</dd>
  <dt>Arrange</dt><dd>Ctrl or Cmd + G creates a frame. Drag its label to move the group.</dd>
  <dt>Alternatives</dt><dd>Select a card or frame and press Ctrl or Cmd + D. Create alternative keeps the asset and opens a lane beside the main direction; Duplicate makes a separate copy. With nothing selected, Alternative layout branches the whole phase. Collapse a lane into a stack or make it the main direction. Replace in Main brings single cards in and moves the cards they replace aside. Approvals never change.</dd>
  <dt>Arrow</dt><dd>Drag the round arrow handle on a card, note or frame to another object. You can also click the handle and then the destination. Hold near an edge to scroll.</dd>
  <dt>Add</dt><dd>N adds a sticky note. Click to type, drag its label to move it, or press Esc to finish writing. Paste a screenshot with Ctrl or Cmd + V.</dd>
  <dt>Revisit</dt><dd>Use History for approval history and Duplicate branch. Changes stay drafts until approved.</dd>
</dl>`;
