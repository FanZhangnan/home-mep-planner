# 家装水电地暖规划

输入自家户型，得到两套 A3 图纸、一份按损耗算好的采购清单，和一份按国标逐条核对的报告。

> 图纸是设计方案。施工前要现场复尺，由持证电工、水暖工和设计人员复核。先看[免责声明](DISCLAIMER.md)。

![点位编号平面图](docs/point-plan.png)

## 三种用法

### 1. 打开网页（业主、工人）

下载 [index.html](index.html)，双击打开。不用联网，不用装东西。拖房间、改尺寸、加点位、看 3D、打印图纸都在里面，改动存在你自己的浏览器里。

### 2. 命令行

需要 Node.js 20.11 以上。导出 PDF 要有 Chrome 或 Edge。没有要安装的依赖。

```sh
cd skills/home-mep-planner/scripts
node mep.mjs init 我家.json        # 生成样例，把数字改成自家的
node mep.mjs check 我家.json       # 查尺寸、查国标
node mep.mjs run 我家.json         # 出图纸和清单
```

户型文件怎么写：[house-format.md](skills/home-mep-planner/references/house-format.md)。

### 3. 给 AI 助手用（skill）

```sh
gh skill install FanZhangnan/home-mep-planner home-mep-planner
```

装好后把户型图或尺寸发给 AI，说“帮我做水电规划”。支持 Claude Code、Codex、Gemini CLI、Cursor 等。需要较新的 GitHub CLI。

## 会得到什么

- **施工图，给工人：** 点位编号和尺寸表、照明、插座、专线、网线、给水、地暖、配电系统图、采购单、下料单、验收单
- **住户图，给业主：** 管线立体图、开关插座用途、哪里不能打孔、地暖分区、花费
- **采购清单：** 图上用量 → 加损耗 → 应买 → 凑成整根整卷 → 余料 → 金额
- **核对报告：** 分“不符合、注意、待实测、符合”，附[国标条文链接](skills/home-mep-planner/references/standards.md)

有不符合项时，命令行不出正式图。

## 限制

- 只支持矩形房间，L 形要拆成两个。不支持弧形墙。
- 不做燃气、排水、通风、消防、结构和防水。
- 承重墙只认你标过的。单价是示例参考价。
- Linux 上导出 PDF 需要装中文字体，例如 `fonts-noto-cjk`。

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

## 许可证

[MIT](LICENSE)。第三方代码见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
