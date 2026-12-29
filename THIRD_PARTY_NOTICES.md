# 第三方代码

| 名称 | 版本 | 许可证 | 位置 |
|---|---|---|---|
| [three.js](https://github.com/mrdoob/three.js) | r188（0.188.0，版本记在 `web/three.version`） | MIT，全文见 [web/THREE-LICENSE.txt](web/THREE-LICENSE.txt) | `web/three.min.js`，并打包进 `index.html` |

`web/three.min.js` 不是手改的文件。three.js 现在只发布 ES 模块，为了让 `index.html` 仍然能双击打开，
用 `tools/vendor-three.mjs` 从 npm 上的官方包生成一份挂在 `window.THREE` 上的普通脚本，只包含本项目用到的类。
升级版本：`node tools/vendor-three.mjs 0.189.0`，然后 `npm run build`、`npm test`、`npm run test:browser`。

其余代码是本项目自己的，用 [MIT 许可证](LICENSE)。
