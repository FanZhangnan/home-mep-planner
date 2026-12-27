# 用到的国家标准

只列条文编号、链接和程序做了什么，不收录标准全文。标准会更新，施工前请核对现行版本。

| 标准 | 用到的条文 | 程序核对什么 |
|---|---|---|
| GB 55038-2025 住宅项目规范 | [第 7.4 节 电气](https://gf.cabr-fire.com/m/article-70107.htm) | 插座回路漏保、2kW 以上电器单独一路、配电箱高度、卫生间等电位、总开关 |
| GB 50096-2011 住宅设计规范 | [第 8.7 节 电气](https://gf.cabr-fire.com/m/article-7261.htm) | 分支线不小于 2.5mm² |
| GB 50054-2011 低压配电设计规范 | [第 6.3 节 过负荷保护](https://gf.cabr-fire.com/article-8358.htm) | 用电电流 ≤ 空开 ≤ 电线载流量 |
| GB 51348-2019 民用建筑电气设计标准 | [第 12.10 节](https://gf.cabr-fire.com/article-35273.htm)、[附录 C](https://gf.cabr-fire.com/article-35274.htm) | 卫生间插座离花洒不小于 1200mm |
| GB 50015-2019 建筑给水排水设计标准 | [第 3.7 节 设计流量和管道水力计算](https://gf.cabr-fire.com/m/article-31356.htm) | 设计秒流量、管径、流速、最不利点水压 |
| GB 50242-2002 建筑给水排水及采暖工程施工质量验收规范 | [第 4.2 节 给水管道安装](https://gf.cabr-fire.com/m/article-16286.htm) | 图纸和验收单里的给水打压值 |
| GB 50303-2015 建筑电气工程施工质量验收规范 | [第 12.2 节](https://gf.cabr-fire.com/m/article-19502.htm) | 墙里线管埋深不小于 15mm（12.2.3 条） |
| GB 50311-2016 综合布线系统工程设计规范 | [第 8 章 电气防护及接地](https://gf.cabr-fire.com/m/article-45325.htm) | 网线和电线的平行间距 |
| JGJ 142-2012 辐射供暖供冷技术规程 | [第 3.4 节](https://gf.cabr-fire.com/m/article-63827.htm)、[第 3.5 节](https://gf.cabr-fire.com/m/article-63831.htm)、[第 3.6 节](https://gf.cabr-fire.com/m/article-63834.htm)、[第 5.4 节](https://gf.cabr-fire.com/m/article-63854.htm)、[第 5.6 节](https://gf.cabr-fire.com/m/article-63859.htm) | 每路长度、分集水器路数、散热量、流速阻力、弯曲半径、地暖打压 |

GB 55038-2025 从 2025 年 5 月 1 日起实施，全部条文强制。其他标准和它不一致的，以它为准；它同时废止了 GB 50096-2011 第 8.7.3、8.7.4、8.7.5、8.7.9 等条（[住建部公告](https://www.mohurd.gov.cn/gongkai/zc/wjk/art/2025/art_66adac27fa2144bb86f98fe4c297efd6.html)）。

## 不是国标、是本项目定的规则

这些是工程做法或作者的取舍，改之前看清影响：

- 房间边线、门窗按真实尺寸；线管走 50mm 左右的网格；墙上只开竖槽，管子中心离墙面 30mm。
- 东西向电管在上、南北向在下，交叉自然错开；吊顶里电在上、水在下，热水在上、冷水在下。
- 末端压降控制：照明 3%，插座 5%。
- 电线占管内截面不超过 40%；一段线管转弯超过 4 个就提醒。
- 地暖每路目标 70m 左右，管间距 200mm，弯曲半径按 8 倍管径取 160mm。
- 电器功率没填时按常见值估，见 `scripts/engine/mep-calc.js` 的 `loadOf`。
- 损耗三档：稳妥、标准、精打细算，见 `scripts/engine/procurement.js` 的 `PRESETS`。
