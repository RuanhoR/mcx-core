import type { PreviewScreen } from "./collect.js";
import type { FormButton } from "./layout.js";

/** Resolve a lang key to its translated text (falls back to the key). */
function tr(lang: Record<string, string>, key: string): string {
  const value = lang[key] ?? key;
  // .lang files store newlines as literal `\n`; the game expands them.
  return value.replace(/\\n/g, '\n');
}

/**
 * Find `<ns>.guide.*` translation keys that actually exist in this project's
 * lang map, so the simulated form shows real content for any addon.
 */
function guideKeys(lang: Record<string, string>): {
  body?: string;
  title?: string;
  buttons: FormButton[];
} {
  const keys = Object.keys(lang).filter((key) => /\.guide\./.test(key));
  const body = keys.find((key) => /\.guide\.main\.body$/i.test(key)) ?? keys.find((key) => /\.body$/i.test(key));
  const title = keys.find((key) => /\.guide\.title$/i.test(key));
  // Prefer the guide's main-menu page buttons (`<ns>.guide.main.<id>`), which
  // is what real guide runtimes show first. Fall back to the older flat keys.
  let buttonKeys = keys.filter(
    (key) => /\.guide\.main\.[^.]+$/i.test(key) && !/\.body$|\.title$/i.test(key),
  );
  if (buttonKeys.length === 0) {
    buttonKeys = keys.filter(
      (key) =>
        !/\.body$|\.title$/i.test(key) &&
        /\.(items|features|flow|wood|stone|iron|diamond|slot|dim|back|pickup|place)$/i.test(
          key,
        ),
    );
  }
  const buttons = buttonKeys.map((key) => {
    const label = tr(lang, key);
    const id = key.slice(key.lastIndexOf('.') + 1).toLowerCase();
    const texture =
      id === 'board' || id === 'wood'
        ? 'textures/ui/gomoku_recipe_board'
        : id === 'book' || id === 'stone'
          ? 'textures/ui/gomoku_recipe_guide'
          : id === 'iron'
            ? 'textures/ui/movechest_recipe_iron'
            : id === 'diamond'
              ? 'textures/ui/movechest_recipe_diamond'
              : undefined;
    return { text: label, ...(texture ? { texture } : {}) };
  });
  return {
    ...(body !== undefined ? { body } : {}),
    ...(title !== undefined ? { title } : {}),
    buttons: buttons.slice(0, 6),
  };
}

/**
 * A board form (15x15 cells) is simulated with the three cell textures so the
 * preview shows a real-looking gomoku board instead of a single "back" button.
 */
function boardButtons(document: PreviewScreen["document"]): FormButton[] {
  const text = JSON.stringify(document);
  const isBoard = /\bdialogBg\b/.test(text) && /grid_item_template/.test(text);
  if (!isBoard) return [];
  const cells: FormButton[] = [];
  for (let i = 0; i < 225; i++) {
    // A few sample stones so the board is not empty.
    const stone = i === 112 ? "cell_black" : i === 113 ? "cell_white" : "cell_empty";
    cells.push({
      text: "",
      texture: `textures/ui/${stone}`,
    });
  }
  return cells;
}

export function simulatedForm(
  screen: PreviewScreen,
  params: URLSearchParams,
  lang: Record<string, string>,
): { title: string; text: string; buttons: FormButton[] } {
  const root = screen.document["root"] as { $panel_id?: string } | undefined;
  const panelId =
    root?.$panel_id ?? screen.target ?? "";
  const title = params.get("formTitle") ?? panelId;
  const keys = guideKeys(lang);
  const text =
    params.get("formText") ??
    (keys.body !== undefined
      ? tr(lang, keys.body)
      : "示例正文（服务端表单的 #form_text 绑定）");
  const buttonsRaw = params.get("formButtons");
  const buttons: FormButton[] = buttonsRaw
    ? buttonsRaw
        .split("|")
        .filter(Boolean)
        .map((value) => {
          const [label, texture] = value.split("::");
          return {
            text: label ?? "",
            ...(texture ? { texture } : {}),
          };
        })
    : boardButtons(screen.document).length > 0
      ? boardButtons(screen.document)
      : keys.buttons.length > 0
        ? keys.buttons
        : [
            { text: "物品一览" },
            { text: "核心特性" },
            { text: "玩法流程" },
          ];
  return { title, text, buttons };
}
