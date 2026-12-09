# 测绘外业记录

登记测区控制点与观测手簿，管理仪器台账与坐标转换，生成测绘成果报告。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台
│   ├── src/domain/           每个模块独立数据计算与状态逻辑
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理）
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 测区登记 | `zone` | 测区登记 | 测区名称、坐标范围、作业日期 |
| 控制点记 | `control` | 控制点记 | 点号、X坐标、Y坐标 |
| 水准观测 | `leveling` | 水准观测 | 起点号、终点号、高差值 |
| 导线记录 | `traverse` | 导线记录 | 测站编号、前视点、水平角 |
| 碎部点记 | `detail` | 碎部点记 | 点号、地物名称、连接关系 |
| 外业草图 | `sketch` | 外业草图 | 图幅编号、草图名称、绘制人员 |
| 卫星定位 | `gnss` | 卫星定位 | 点号、卫星数量、定位精度 |
| 实地拍照 | `photo` | 实地拍照 | 照片编号、拍摄对象、拍摄方位 |
| 仪器台账 | `instrument` | 仪器台账 | 仪器编号、检定日期、精度等级 |
| 标石记录 | `monument` | 标石记录 | 点号、标石类型、埋设日期 |
| 坐标转换 | `transform` | 坐标转换 | 源坐标系、目标系、转换参数 |
| 界址记录 | `boundary` | 界址记录 | 界址点号、相邻宗地、边长距离 |
| 内业审查 | `review` | 内业审查 | 图幅编号、审查结论、审查人员 |
| 测绘报告 | `report` | 测绘报告 | 项目名称、完成日期、提交单位 |
| 成果归档 | `archive` | 成果归档 | 档案编号、归档日期、保管期限 |
| 平差计算 | `calc` | 平差计算 | 项目编号、平差方法、闭合精度 |
| 元数据录 | `metadata` | 元数据录 | 项目编号、采用基准、比例尺 |
| 外业交接 | `handover` | 外业交接 | 交出人员、接手人员、交接区域 |

## 水准观测凭据

水准观测的「记录观测」不是简单改状态：服务会先核验起终点都有当前有效的控制点记录，
再把本次采用的起终点控制点、观测区段与读数固化成一条观测凭据（存
`survey-field-desk:leveling-vouchers`）。凭据签发后不再被重签改写，重测录入同号控制点
也不会替换已办结观测的观测基础。

控制点「撤回记录」会与在途水准确认对账：

- 原点被撤回且没有签认替代点：凭据转「待复核」，只能留下可继续办理的原单，平差不得先做；
- 原点被撤回但替代点已签认且仍有效：凭据转「替代点已签认」，平差可立即执行本轮；
- 已办结的凭据留档，撤回只追加复核说明，不改平差结果。

平差页的「执行本轮平差」只从已受理且对本次适用的凭据取点号、区段与读数；「核对观测凭据」
输出凭据里的实际点位、平面距离、读数与能否执行。

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 跨模块数据流按需加载：打开台账不展开引算记录时不下载 `cross-module` 分包。
- 生产构建额外生成 `.br` / `.gz` 预压缩件；静态托管开启压缩后按压缩字节传输。
- 想回到初始数据：清掉浏览器里 `survey-field-desk:entries` 这一项，或调用 `resetModule(模块)`。
