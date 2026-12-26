# 户型文件怎么写

完整例子见 [../assets/example-house.json](../assets/example-house.json)。也可以直接用网页“导出工程文件”得到的 JSON。

**三条约定**

1. 单位全部是毫米。3.6 米写 `3600`。
2. 上北下南左西右东，指图纸方向，不必是真实朝向。`x` 往右，`y` 往上。
3. 房间写内墙净尺寸。相邻房间之间留的空隙就是墙厚，一般 100–300。

## 房间 rooms（必填）

```json
{ "id": "BR1", "name": "主卧", "type": "bedroom", "x": 7000, "y": 0, "w": 3300, "h": 3900, "heating": true }
```

`x`、`y` 是房间西南角，`w` 东西宽，`h` 南北深。`type` 可用：`living` 客餐厅、`bedroom` 卧室、`kitchen` 厨房、`bathroom` 卫生间、`balcony` 阳台、`other` 书房走廊等。`heating` 不写时看顶层的 `floorHeating`。

只支持矩形。L 形房间拆成两个矩形，中间留墙厚，再在拆开处开一扇足够宽的门。

## 门窗 openings

```json
{ "type": "door", "room": "BR1", "wall": "west", "offset": 2800, "width": 900 }
```

- `wall`：`north`、`south`、`east`、`west`，站在 `room` 里看是哪面墙。
- `offset`：南北墙从**西端**内墙角量，东西墙从**南端**内墙角量，到门窗近边。
- 两个房间共用的门只写一次，另一边自动开口。
- 窗加 `sill`（窗台高，默认 900）和 `height`（默认 1500）。门高默认 2100。
- 一扇内门都没写时，程序会猜几扇门并列在提示里。不想让它猜，写 `"autoDoors": false`。

## 承重墙 bearingWalls

```json
{ "room": "BR1", "wall": "west", "offset": 0, "length": 2800 }
```

照原始结构图标。`offset`、`length` 不写就是整面墙。管线只从承重墙的门洞过。

## 点位 points

```json
{ "type": "socket_5", "room": "LD", "wall": "west", "offset": 400, "height": 300, "name": "扫地机器人插座", "powerKw": 0.1 }
```

`offset` 量到底盒或水口中心，规则同门窗。灯写 `x`、`y`，从房间西南角量，不写就在正中间。

- 不写 `points`：按常用做法自动补齐。
- 写了 `points`：只用你写的。想在此基础上补齐，加 `"autoPoints": true`。
- 开关默认控制本房间的灯；控制别的灯写 `"controls": ["灯的id"]`，同时给那盏灯写 `id`。
- 大功率电器填 `powerKw`，用来核对空开和电线。2kW 以上单独一路，加 `"circuit": "appliance"`。

| type | 是什么 | 默认高度 |
|---|---|---|
| `socket_5` | 五孔插座 | 300 |
| `socket_usb` | 床头五孔+USB | 650 |
| `socket_tv` | 电视/桌面联排插座 | 400 |
| `socket_kit_sw` | 厨房台面带开关插座 | 1100 |
| `socket_under_sink` | 水槽下电器插座(净水/洗碗机) | 500 |
| `socket_fridge` | 冰箱常电独立插座 | 500 |
| `socket_hood` | 油烟机/壁挂炉高处插座 | 2150 |
| `socket_wet` | 卫浴防溅插座(智能马桶/吹风) | 400 |
| `socket_ac` | 16A空调专用插座 | 2200 |
| `switch_1` | 照明开关(单开/双控) | 1300 |
| `light_main` | 房间主灯/吸顶灯 | 顶面 |
| `panel_main` | 全屋强电配电箱 | 1800 |
| `weak_box` | 多媒体光纤弱电箱 | 350 |
| `weak_rj45` | 超六类千兆网络面板 | 350 |
| `water_main` | 入户进水总阀+前置预留 | 450 |
| `water_heater` | 燃气/电热水器接口 | 1350 |
| `tap_shower` | 淋浴花洒混水口 | 1100 |
| `tap_basin` | 台盆/水槽冷热水口 | 500 |
| `tap_cold` | 冷水角阀口(马桶/洗衣机) | 250 |
| `manifold` | 地暖分集水器箱 | 400 |

`tap_basin` 用在厨房水槽时加 `"fixture": "sink"`；`tap_cold` 用在洗衣机时加 `"fixture": "washer"`。

## 家具 furniture

```json
{ "room": "KIT", "kind": "cabinet", "wall": "north", "offset": 0, "length": 2400, "depth": 600 }
```

`cabinet` 地柜、`wardrobe` 衣柜、`vanity` 浴室柜、`appliance` 冰箱洗衣机，这几种下面不铺地暖。`bed`、`sofa`、`tv_stand`、`table` 只画位置。

## 其他顶层字段

| 字段 | 说明 | 不写时 |
|---|---|---|
| `name` | 图纸上的名字 | 我家 |
| `ceilingHeight` | 楼板到地面净高，毫米 | 2800 |
| `grossArea` | 建筑面积，㎡，算人工用 | 套内面积 × 1.22 |
| `floorHeating` | 有没有地暖 | 没有 |
| `craft` | `water-ceiling-power-floor` 水走顶电走地、`all-ceiling` 全走顶、`all-floor` 全走地 | 水走顶电走地 |
| `measured` | 实测值：`inletMPa` 水压、`heatLoadWm2` 热负荷、`supplyC`/`returnC` 供回水温度、`finishMm`/`fillMm`/`insulationMm` 地面各层厚度 | 用假设值 |
| `waste` | 损耗。`"safe"`、`"normal"`、`"tight"`，或按类写百分数，如 `{"wire": 15, "PPR": 20}` | safe，多数材料 20% |
| `prices` | 单价，名字用采购清单的“编号”列，如 `{"PPR-20": 9.8}` | 示例参考价 |

`waste` 的类别：`PPR` 水管、`PVC` 穿线管、`wire` 电线、`weak` 网线、`heating` 地暖管、`board` 保温板、`fitting` 管件、`box` 底盒。
