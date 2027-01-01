/** Name of the frame in which the handbook shows a screen as a picture (modules/help/picture.tsx). */
export const PICTURE_FRAME = "help-picture";
/** This page is such a picture: real and up to date, but it can neither take the focus nor change anything. */
export const PICTURE = window.parent !== window && window.name === PICTURE_FRAME;
if (PICTURE) HTMLElement.prototype.focus = () => {};
