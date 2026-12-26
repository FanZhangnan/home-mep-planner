# 命令行、AI 助手和改代码

[回到首页](../README.md)

## 命令行

需要 Node.js 20.11 以上。导出 PDF 要有 Chrome 或 Edge，Linux 上还要装中文字体，例如 `fonts-noto-cjk`。没有要安装的依赖。

```sh
cd skills/home-mep-planner/scripts
node mep.mjs init 我家.json        # 生成样例，把数字改成自家的
node mep.mjs check 我家.json       # 查尺寸、查国标
node mep.mjs run 我家.json         # 出图纸和清单
```

户型文件怎么写：[house-format.md](../skills/home-mep-planner/references/house-format.md)。尺寸按毫米录入，不取整。也可以用网页导出的工程文件，但网页里填的尺寸已经取过整，要先改回实测值。

`run` 会生成施工图、住户图、采购清单、点位尺寸表、可导入网页的工程文件和核对报告。有不符合项时不出正式图。

## 给 AI 助手用（skill）

```sh
gh skill install FanZhangnan/home-mep-planner home-mep-planner
```

装好后把户型图或尺寸发给 AI，说“帮我做水电规划”。支持 Claude Code、Codex、Gemini CLI、Cursor 等。需要较新的 GitHub CLI。

## 源码

```
index.html                              打包好的网页，由 tools/build.mjs 生成，不要手改
web/                                    网页界面、2D 编辑、3D 场景
skills/home-mep-planner/SKILL.md        给 AI 的说明
skills/home-mep-planner/scripts/
  mep.mjs                               命令行
  house-input.mjs                       读户型文件、查错
  engine/mep-router.js                  布管：标高、避让、地暖盘管、碰撞检查
  engine/mep-calc.js                    国标核对
  engine/procurement.js                 损耗和买料
  engine/product-engine.js              点位尺寸、回路、预算
  engine/blueprint-sheets.js            两套图纸
  engine/floorplan-templates.js         内置户型、点位规则
tests/                                  测试
```

规则只有一份，在 `engine/`，网页、命令行和 skill 都用它。

## 改代码

```sh
npm run build          # 改了 web/ 或 engine/ 后重新生成 index.html
npm test               # 内置户型回归 + 随机户型压力测试
npm run test:browser   # 打开真实浏览器验收
```

改国标或默认值时，请在说明里写清条文编号和链接，不要贴标准全文。
