import { common, createLowlight } from "lowlight";

/** Syntax colouring for code blocks (the ~35 most common languages), shared by the editor and the saved text. */
export const lowlight = createLowlight(common);
