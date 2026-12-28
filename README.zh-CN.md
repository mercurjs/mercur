<br>
<p align="center">
  <a href="https://github.com/mercurjs/mercur">
    <img width="100%" alt="Mercur Admin Vendor Storefront" src="https://github.com/user-attachments/assets/4a0c801b-1d69-40dc-a075-f96a97774079" />
  </a>
</p>

<h1 align="center">
  Mercur
</h1>

<div align="center">
  <h3>开源电商平台（marketplace）框架，Mirakl 的替代方案。</h3>
</div>

<h4 align="center">
  <a href="https://mercurjs.com/">官网</a> ·
  <a href="https://docs.mercurjs.com">文档</a> ·
  <a href="https://demo.mercurjs.com/">在线演示</a> ·
  <a href="https://discord.gg/hnZBzc4NJU">Discord</a>
</h4>

<div align="center">

  [![License](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/mercurjs/mercur/tree/main?tab=MIT-1-ov-file)
  [![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](https://github.com/mercurjs/mercur/issues/new/choose)
  [![Support](https://img.shields.io/badge/support-contact%20author-blueviolet.svg)](https://www.mercurjs.com/contact)
  [![GitHub closed issues](https://img.shields.io/github/issues-closed/mercurjs/mercur)](https://github.com/mercurjs/mercur/issues?q=is%3Aissue%20state%3Aclosed)
    <br>
    <br>
  [![Discord](https://img.shields.io/badge/Discord-Join%20Chat-5865F2?logo=discord&logoColor=white)](https://discord.gg/hnZBzc4NJU)

</div>

## Mercur 是什么

<img width="100%" alt="demo-screen" src="https://github.com/user-attachments/assets/8b73163c-230a-46c4-b86c-fed4fa339964" />

**Mercur** 是一个开源、无头（headless）的多商户电商平台框架。在一个可以从底层改造的电商核心之上，叠加商户入驻、多商户商品目录、报价（offers）、佣金和自动打款。你可以运营 B2C、B2B 或混合型平台，不必在「被 SaaS 平台抽走利润」和「从零自建」之间二选一。

- **平台归你所有，不抽成**：自托管在自己的基础设施上，源码完全开放。不按 GMV 抽百分比，不按交易收费，没有供应商锁定——数据、客户和路线图都由你掌控。
- **为平台模式而生**：商户入驻、多商户目录、报价、佣金、自动打款都是内置能力——多个卖家可以对同一件商品各自报价，你不用在单商户电商引擎上重建平台逻辑。
- **无头且可定制，无需 fork**：TypeScript、事件驱动、API 优先，可以对接任何店铺前端。通过可组合的架构扩展或覆盖工作流、商品和商户规则，适配最复杂的 B2B 与多商户模型，无需改动核心代码。
- **站在 [Medusa](https://medusajs.com/) 的肩膀上**：继承成熟、久经实战的电商核心——商品目录、订单、支付、物流、税务和库存——不用重复造轮子。Mercur 在 **[Medusa](https://medusajs.com)** 之上增加了平台层。
- **生产可用，AI 原生**：现在就可以用它运营真实的电商平台；架构为 AI 辅助开发而设计——可自省（introspectable）、API 优先的技术栈，与你的 AI 编程工具配合默契。

![Mercur 使用场景](https://github.com/user-attachments/assets/808e283e-6d42-4c9f-bcd7-53c318f6f1e3)

<!-- GETTING STARTED -->

## 快速开始

按以下简单步骤，在本地跑起一个电商平台。

### 前置要求

运行 Mercur 需要：

- Node.js（版本 >=20.x）
- PostgreSQL（版本 >=13.x）
- Redis
- Bun _（推荐）_

> 如果想启用可用的集成（例如 Stripe Connect 打款、Resend 邮件、Algolia/Meilisearch 搜索），你可能需要为每个集成获取额外的凭证，并加入 `.env` 文件。

### 安装

1. 创建一个新的 Mercur 项目

   ```sh
   bun create mercur-app@latest my-marketplace
   ```

2. 启动开发服务器

   ```sh
   cd my-marketplace
   bun run dev
   ```

3. 访问你的平台
   - 后端 API：`http://localhost:9000`
   - 管理后台：`http://localhost:9000/dashboard`
   - 商户后台：`http://localhost:9000/seller`

   平台开箱自带一个演示店铺——一个可以直接使用的卖家账号（`seller@mercur.dev` / `supersecret`），附带完整的商品与报价目录，你可以立即体验管理后台和商户后台。用这组凭证登录商户后台，或者在管理后台管理一切。

### 技术栈

- [Medusa.js](https://medusajs.com/)
- [TypeScript](https://www.typescriptlang.org/)
- [React.js](https://reactjs.org/)
- [Vite](https://vitejs.dev/)
- [Node.js](https://nodejs.org/)
- [PostgreSQL](https://www.postgresql.org/)
- [Redis](https://redis.io/)

## 架构

Mercur 是模块化的。每个部分都是独立的应用，可以单独部署，通过 API 与核心通信。

- **Mercur Core**：Medusa 之上的平台引擎，包含商户、佣金、打款和多商户基础能力。
- **管理后台（Admin Panel）**：平台运营方管理商户、目录、分类、佣金和规则。
- **商户后台（Vendor Panel）**：卖家管理自己的商品、订单和打款。
- **店铺前端（Storefronts）**：面向客户的 B2C/B2B 应用，支持多商户浏览、购物车和结账。

<img width="100%" alt="Mercur Admin Vendor Storefront" src="https://github.com/user-attachments/assets/cda889e8-03fe-4ac1-9999-3c798bc61f5f" />

## 本仓库包含什么

这是 Mercur 的开发 monorepo：`@mercurjs/core` 插件、React + Vite 的管理和商户后台、`@mercurjs/cli`、类型化 API 客户端、后台 SDK、Stripe Connect 打款提供方，以及跨包集成测试套件。如果你只是想搭建一个电商平台，运行 `bun create mercur-app@latest` 即可（见[快速开始](#快速开始)）——只有想为 Mercur 本身做贡献时才需要克隆本仓库。

## 部署

Mercur 是普通的 Node.js 应用，后端是 PostgreSQL 和 Redis，因此无论以容器方式发布、用 Kubernetes 编排、推到托管云，还是锁在隔离网络（air-gapped）里，部署方式都一样。没有要你接受的专有运行时，也没有被迫使用的托管层级，平台跑在哪里、数据放在哪里，完全由你决定。想要托管后端？Mercur 也可以部署到 [Medusa Cloud](https://medusajs.com/pricing/)，支持推送即部署和自动扩缩容。

## 许可证

本仓库是 **Mercur 核心**，采用 [MIT 许可证](./LICENSE)，完全开源。它是 [Medusa](https://medusajs.com) 之上的平台引擎——商户、多商户目录、报价、佣金和打款，以及自己运营平台所需的管理与商户后台和 API。

**Mercur Enterprise** 在此基础上增加一套授权的高级模块（EAN 匹配与去重、Buy Box／最优报价引擎、主数据治理、多渠道库存同步、自动分账打款、商户 KYC 等等），全部由核心团队维护、测试和升级。与开源核心一样，Enterprise 部署运行在你自己的基础设施上。

它还附带与平台构建者的直接支持关系：专属支持渠道、带保证响应时间的合同 SLA、优先的 bug 修复与安全补丁，以及上手到上线的全程架构指导。更高等级的支持还包括优先升级通道和指定的技术联系人。

[预约 Mercur Enterprise 演示](https://www.mercurjs.com/enterprise)。

## 专业服务

Mercur 由 [Rigby](https://rigbyjs.com) 构建和维护，这支团队设计、构建并上线过多个生产环境的多商户电商平台。如果你不想单打独斗，我们可以与你的工程师并肩工作——从架构评审、把 Mercur 集成进现有技术栈，到加固、扩容和按时上线。[联系我们的团队](https://www.mercurjs.com/contact)。

## 参与贡献

Mercur 是开源项目，我们鼓励每个人帮助它变得更好。如果你有兴趣为项目做贡献，请阅读我们的[贡献指南](./CONTRIBUTING.md)和[行为准则](./CODE_OF_CONDUCT.md)。

对贡献有任何疑问，欢迎加入我们的 [Discord 服务器](https://discord.gg/hnZBzc4NJU)——我们乐意帮忙！

发现了 🐛 或有功能建议？欢迎在 GitHub 上[创建 issue](https://github.com/mercurjs/mercur/issues/new/choose)。

## 升级

关注[发布说明](https://github.com/mercurjs/mercur/releases)，让你的 Mercur 平台保持最新。

## 贡献者

<a href="https://github.com/mercurjs/mercur/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=mercurjs/mercur" alt="Mercur 贡献者" />
</a>

## Star 历史

<a href="https://star-history.com/#mercurjs/mercur&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./.github/assets/star-history-dark.svg" />
    <img src="./.github/assets/star-history.svg" alt="Star 历史图" width="70%" />
  </picture>
</a>
