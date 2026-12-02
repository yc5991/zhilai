# 职来 · Zhilai

[![CI](https://github.com/yc5991/zhilai/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/yc5991/zhilai/actions/workflows/ci.yml)

职来汇总公开的校招与实习信息。按届别、城市、行业和岗位筛选机会，投递前可以打开官方公告核对条件和截止时间。

[打开职来](https://copyorange.cn/career-come/) · [订阅招聘更新](https://copyorange.cn/career-come/feed.xml) · [补充或纠正信息](https://github.com/yc5991/zhilai/issues/new/choose)

Zhilai is a Chinese-language directory for campus recruiting and internships. Filter listings by graduation year, industry, city, or role, then follow the official listing to verify the requirements.

## 使用

- 在详情里核对招聘来源和核验日期。超过时效的条目会标记为待核验，未知日期显示为「未说明」。
- 在投递看板记录进度，导出 JSON 备份，或把招聘日期导入支持 `.ics` 的日历。
- 投递记录默认保存在当前浏览器。职来官网支持使用同步码跨设备合并投递记录。请保管好同步码，官网会在启用同步后接收投递记录和备注。
- 本地运行和静态托管支持完整的清单、筛选、投递看板、备份、日历和 Atom 订阅。云同步入口仅在官网启用。

## 本地运行 · Run locally

需要 Node.js 22 或更高版本。

```sh
npm ci
npm run build:feed
npm run dev
```

打开 `http://127.0.0.1:8890/`。数据集版本和核验规则见 [data/meta.json](data/meta.json)。

```sh
npm test
npm run validate
npm run release:public
```

最后一个命令在 `.release/` 下生成静态站点目录和文件清单。发布后可保留固定的 `feed.xml` 地址供订阅。

## 参与贡献 · Contributing

欢迎补充企业、实习和校招批次，也欢迎报告过期或失效的入口。请提供企业名称、官方链接、实际核验日期和改动依据。提交数据和代码前可查看 [贡献指南](CONTRIBUTING.md)。

职来由个人维护。岗位、资格和截止时间以企业官方公告为准。代码许可证见 [LICENSE](LICENSE)。
