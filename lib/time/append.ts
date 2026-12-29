/** A picked common item fills an empty box, else is appended with "; ". */
export const appendItem = (text: string, item: string): string => (text.trim() ? `${text.trim()}; ${item}` : item);
