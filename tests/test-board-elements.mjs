// Small tiles load a shrunk copy of a draft. Dialogs that show the picture large, and everything else, keep the original.
import assert from 'node:assert/strict';
import {mediaURL, preview, tileURL} from '../web/board-elements.js';

const draft = {url:'/drafts/abc.png'};
assert.match(preview(draft), /src="\/drafts\/abc\.png\?s=1024"/);
assert.match(preview(draft, {controls:true}), /src="\/drafts\/abc\.png"/);
assert.equal(mediaURL(draft), '/drafts/abc.png');
assert.equal(tileURL({url:'/drafts/abc.mp4'}), '/drafts/abc.mp4');
assert.equal(tileURL({url:'/storyboard-art/concept.jpg'}), '/storyboard-art/concept.jpg');
assert.equal(tileURL(null), '');
console.log('PASS small tiles use shrunk drafts, dialogs use originals');
