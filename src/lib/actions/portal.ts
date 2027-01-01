/**
 * Moves an element to the end of <body>: a fixed overlay drawn inside a page whose transition
 * transforms it would otherwise be placed and clipped relative to the page, not the window.
 */
export function portal(node: HTMLElement) {
	document.body.appendChild(node);
	return {
		destroy() {
			node.remove();
		}
	};
}
