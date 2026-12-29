// ================================================================
// app/utils/search-scroll-utils.ts
// Helpers for word marking / un-marking inside chat bubbles
// ================================================================

/**
 * Wrap the first occurrence of `word` inside `el` in a <mark> tag
 * and return a cleanup function.
 */
export const addWordHighlight = (el: HTMLElement, word: string) => {
  if (!word) return () => {};
  const regex = new RegExp(
    `(${word.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\$&")})`,
    "i",
  );

  const recurse = (node: Node): boolean => {
    if (node.nodeType === Node.TEXT_NODE) {
      const m = (node.textContent ?? "").match(regex);
      if (m) {
        const mark = document.createElement("mark");
        mark.className =
          "bg-yellow-400/25 dark:bg-yellow-300/20 px-[1px] rounded-sm";
        mark.textContent = m[1];

        const parts = (node.textContent ?? "").split(regex);
        const frag = document.createDocumentFragment();
        frag.append(
          parts[0]
            ? document.createTextNode(parts[0])
            : document.createTextNode(""),
        );
        frag.append(mark);
        frag.append(
          parts[2]
            ? document.createTextNode(parts[2])
            : document.createTextNode(""),
        );
        node.parentNode?.replaceChild(frag, node);
        return true;
      }
    } else {
      for (const child of Array.from(node.childNodes)) {
        if (recurse(child)) return true;
      }
    }
    return false;
  };

  const success = recurse(el);

  return () => {
    if (!success) return;
    // unwrap <mark>
    el.querySelectorAll("mark").forEach((m) => {
      m.replaceWith(document.createTextNode(m.textContent ?? ""));
    });
  };
};

/**
 * Highlight *all* occurrences of `word` inside any element that carries
 * data-bubble. Returns a cleanup function that removes all marks.
 */
export const highlightAll = (root: HTMLElement, word: string) => {
  if (!word) return () => {};

  const regex = new RegExp(
    `(${word.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\$&")})`,
    "gi",
  );

  const marks: HTMLElement[] = [];

  root.querySelectorAll<HTMLElement>("[data-bubble]").forEach((bubble) => {
    bubble.childNodes.forEach((node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const parts = (node.textContent ?? "").split(regex);
        if (parts.length === 1) return; // nothing matched

        const frag = document.createDocumentFragment();
        parts.forEach((p) => {
          if (regex.test(p)) {
            const mark = document.createElement("mark");
            mark.className =
              "bg-yellow-400/25 dark:bg-yellow-300/20 px-[1px] rounded-sm";
            mark.textContent = p;
            marks.push(mark);
            frag.append(mark);
          } else {
            frag.append(document.createTextNode(p));
          }
        });
        node.parentNode?.replaceChild(frag, node);
      }
    });
  });

  /* Cleanup */
  return () => {
    marks.forEach((m) => {
      m.replaceWith(document.createTextNode(m.textContent ?? ""));
    });
  };
};
