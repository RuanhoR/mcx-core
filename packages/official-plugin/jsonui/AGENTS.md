# AGENTS.md — @mbler/mcx-plugin-jsonui (official-plugin)

pnpm workspace 包 `@mbler/mcx-plugin-jsonui`。把 `<Ui type="jsonui">` 编译成 Minecraft Bedrock JSON UI。预览前端在 `frontend/`（Vue 3 + TS + Vite + ESLint）。

## 命令

```bash
pnpm build              # rolldown 编译插件 + vite 编译 frontend → dist/
pnpm build:frontend     # 只编译前端
pnpm dev:frontend       # Vite dev server（代理 /api /events /texture /screenshot 到预览后端）
pnpm type-check         # tsc + vue-tsc
pnpm lint               # eslint src + frontend
pnpm exec vitest run    # 单测（从本目录运行只跑本包测试；从 mcx-core 根运行跑全部）
```

## 架构

- `src/parse.ts` — `<Ui>` → JSON UI 文档；含 shorthand、预设、模板插值、CSS 应用
- `src/css.ts` — postcss 解析 `<style>`；CSS → JSON UI 属性（`background-color`/`border`/`padding` 等）
- `src/template.ts` — `{{ expr }}` 与 `:prop` 编译期插值（只接受字面量）
- `src/availability.ts` — `server_form` / `file` / `hud` / `vanilla` / `none` 适配器；`root-base`
- `src/plugin.ts` — 编译器插件钩子（`onTransform` / `onThrow` / `onBuildEnd`）
- `src/preview/` — 预览服务器 + 布局引擎 + 截图（PNG/SVG）+ 字体
- `frontend/` — Vue 前端（见下）

## 类型规范（强制）
- **全程完整类型，禁止 `any` / `unknown`**。JSON UI 值统一用 `JsonUIValue` / `JsonUIElement` / `JsonUIDocument`（见 `src/types.ts`）。
- 数组索引用显式默认值或类型收窄，不要 `!` 非空断言掩盖；`exactOptionalPropertyTypes` 开启，可选属性返回类型写 `T | undefined` 而不是 `T?`。
- CSS/HTML 用 `StyleRule` / `HTML_TAG_MAP` 等自有类型；模板变量用 `TemplateVars`。

## 坑（血泪，别踩）

### JSON UI 属性类型（会静默出错或崩溃）
- **`size`/`offset`/`grid_dimensions` 必须是数组**。shorthand `size="100%,100%"` 由 `passThroughProps` 拆成 `["100%","100%"]`；纯数字才转 number。曾经 `Number("100%")` → `NaN` → JSON `null`，导致整棵面板塌成原点、文字挤中间。
- **`grid_dimensions="2,3"` 必须转成 `[2,3]`**（也走 shorthand）。字符串 `"2,3"` 会让游戏崩。
- **`grid_rescaling_type="vertical"` 会崩游戏**（CUI 文档明确警告）。不要用。
- **`button` 不支持 `text` 属性** —— 必须用子 `<label text="...">`。
- **`collection_name` 是 grid/stack_panel 的属性；`binding_collection_name` 是 binding 对象里的字段**。写错一个就不显示按钮。
- **binding 要生效必须 `binding_name_override: "#text"`** —— 否则 `#form_text`/`#form_button_text` 只设置变量，不应用到 text 属性，游戏里显示原始 key。
- 固定 `grid_dimensions` 会生成固定数量格子（如 6 个空按钮）。按钮数量要跟 `form_buttons` collection 走，用 `stack_panel` + `factory` 或 grid + `#form_button_contents` → `#collection_length`，不要写死格子数。

### server_form 路由 / 可见性
- `form_root` 预设生成 `$panel_id="<marker>"` + 可见性绑定 `(not( (#title_text - '<marker>') = #title_text))`。**表单标题必须带 marker** 才显示。
- `root-base="server_form.long_form"` 让 root 继承原版表单外观（灰框+标题+按钮）；不写则完全自定义（如书本）。
- 编译产物里 root 是顶层 `root` 元素，模板元素（如 `formButton`）是顶层定义；`grid_item_template="@<ns>.formButton"` 指向它。
- 预览的 `buildDocument` 会把 `<panel id="root">` 和模板都塞进 `<Ui>` 根元素的 controls —— `collect.ts` 对 `server_form` 把 `rootId` 归一到 `root`，否则模板会当普通控件渲染成多余一行。

### 预览（preview）与游戏一致性
- 游戏会注入 `#title_text`/`#form_text`/`#form_button_text`/`form_buttons`；**预览必须模拟**，否则根被隐藏、`#form_text` 原样显示、按钮不展开。
- `layoutDocument` 的 `form` 选项注入模拟表单；`/api/screen` 与 `/api/screenshot` 返回 `form`（可用 `formTitle`/`formText`/`formButtons` 查询参数覆盖，`formButtons` 用 `|` 分隔）。
- 预览只渲染 `rootId` 指定的根；`server_form` 文档 rootId 归一到 `root`。
- 截图 API `/api/screenshot` 渲染结果与前端共用 `layoutDocument`，所以两边一致。
- Vue 前端用 `vue-tsc` + `@vue/tsconfig`，**不要手写 `declare module '*.vue'`**（`vue-tsc` 自动识别）。
- 前端 `eslint.config.js` 的 `files` 模式相对 **cwd**（本包根），所以要用 `**/src/**/*.ts` 而不是 `src/**/*.ts`。
- 热更新：服务端 `fs.watch` → SSE `event: reload` → 前端 `EventSource` → `loadScreens(true)`；`dev:frontend` 用 Vite proxy 连预览后端。

### 构建 / 打包
- `rolldown.config.mjs` 原来有第二个配置把 `src/preview/client.ts` 打成浏览器 bundle；**已删除**，改由 `frontend/`（Vite）产出 `dist/frontend/`。`server.ts` 服务 `dist/frontend/index.html` 与 `/assets/*`。
- `dist/frontend/` 的 JS 入口文件名固定 `assets/index.js`（Vite `rollupOptions.output.entryFileNames`），方便 server 服务。
- 插件通过 workspace root 的 `file:` 依赖链接到示例 addon（`node_modules/@mbler/mcx-plugin-jsonui` 是 symlink）。**改了插件源码要 `pnpm build` 重新产出 `dist/`**，addon 才会用到新代码。
- 本包加依赖用 `pnpm --filter @mbler/mcx-plugin-jsonui add -D <pkg>`（从 mcx-core 根），不要直接在子目录 `pnpm add`。

### 翻译 / 语言
- 服务端表单正文、按钮文案用 `{ translate: "<lang key>" }`（RawMessage），**语言自适应**跟随游戏设置。
- **翻译键放资源包 `resources/texts/{zh_CN,en_US}.lang`，不是行为包 `behavior/texts/`**（后者只放 `pack.name`/`pack.description`）。
- JSON UI 里 `<label text="<lang key>">` 游戏会自动查 lang；但脚本 `Form.body()` 传普通字符串不会翻译 —— 必须 RawMessage。

## 简短属性 / 预设（省去长 JSON）

编译期自动生成，别在属性里写长 JSON：
- `preset="form_root" marker="<id>"` → `$panel_id` + 标题可见性绑定
- `preset="form_button"` → 焦点属性 + `button.form_button_click` 映射 + collection_details
- `preset="close_button"` → `button.menu_exit` 映射
- `bind="form_text"` / `form_length` / `form_button_text` / `title_text` → 对应 bindings
- 通用：`bind-name="#foo"`、`bind-to="#text"`（= `binding_name_override`）、`bind-collection="form_buttons"`、`bind-type="collection"` —— 自动生成 binding 对象
- `style="html"` + `<style>` CSS（postcss）：`div`→`panel`、`button`→`button`、`img`→`image`、`span`/`p`→`label` 等；CSS 支持 `.class`/`#id`/`tag` 选择器，`color`/`background-color`/`background`/`border`/`border-radius`/`padding`/`font-size`/`text-align`/`opacity` 等 → JSON UI 属性（背景/边框会插入合成子 image 控件）。

## 编译期插值
- `{{ NAME }}` 在文本/属性值中替换为 `<script>` 里的 `const NAME = <字面量>`（静态，编译期决定）。
- `:prop="expr"` 把 `expr` 当字面量/变量求值后写入属性（不是 Molang 绑定；Molang 走正常属性 `:xxx="Molang..."`，由 mcx-component 的 Molang 在运行时处理）。
- 只支持字面量（数字/字符串/数组/对象/true/false），**不支持运行时计算**。

## 预览前端（frontend/）
- 结构：`main.ts`、`App.vue`、`usePreview.ts`（SSE/状态）、`api.ts`、`paint.ts`（调 `layoutDocument`）、`types.ts`、`style.css`、`components/`。
- `ScreenDocument.form` 由后端注入模拟表单，前端编辑后通过 `currentForm()` 传给 `paintScreen`。
- 左侧文件树 + 中间画布 + 右侧 JSON inspector；顶部连接点离线变色；`reload` 按钮手动刷新。
- 截图 API 与前端共用布局引擎，保证 `mcx-plugin-jsonui preview` 和截图一致。

## 注意
- `files` 字段包含 `dist`、`bin`、`README.md`、`LICENSE`；`frontend/` 源码不发布，只发布编译后的 `dist/frontend/`。
- `getFormTitle()` 在 `mcx-tsc` 下可能报类型错 —— 脚本侧直接硬编码 marker 字符串。
- 预览里 `#form_*`/`#title_text` 会显示模拟值；这是有意的，游戏里由表单注入真实值。
- 测试里 `packages/client` 的两个测试文件因根 `@minecraft/server` 是 types-only stub（无 runtime 入口）会报解析错误 —— 与 jsonui 无关，别误判为回归。

### html style / <book> 与类型检查
- `style="html"` 的 `.mcx`（含 `<style>` CSS、`<book>` 等功能块）**当前 `mcx-tsc`（`@mbler/mcx-server`）不支持解析**，会报 TS1005。等 mcx-server 支持后再去掉 exclude。
- 暂时在 `tsconfig.json` 里 `exclude` 掉 html-style 的 `.mcx`（构建仍由 jsonui 插件完整验证）。

### 资源导入（assets）
- `.mcx` 的 `<script>` 里 `import name from "./assets/ui/foo.png"`，模板里 `texture="@name"` 引用。
- 编译时 PNG 被复制到 RP `textures/ui/`；预览时也解析（缓存到临时目录）。
- `<book>` 功能块（html style）：内部 `<div>` 均分到书页（两页一个 spread），非 `div` 子项自动包一层 `div`。
