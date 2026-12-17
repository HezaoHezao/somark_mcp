# SoMark MCP Server - 开发文档

## 简介

SoMark MCP Server 是一个基于 Model Context Protocol (MCP) 的服务器，用于对接 SoMark API 的文档解析功能。

## 主要功能

提供文档解析工具，支持将 PDF 和图片文件高精度解析为 Markdown、JSON 格式。

## API 对接

### 接口信息

- **API Base URL**: 登录会话自带地址；也可用 `SOMARK_API_BASE_URL` 固定
  - 中国大陆（使用 API Key 时的默认值）: `https://somark.cn/api/v1`
  - 中国大陆以外（含中国台湾、中国香港、中国澳门）: `https://somark.ai/api/v1`
- **使用的接口**: `/parse/sync` - 同步文档解析接口
- **认证方式**: 登录会话用 `Authorization: Bearer`，API Key 用 `multipart/form-data` 请求体中的 `api_key` 字段。一次请求只带其中一种

### 接口功能

将 PDF 或图片文件解析为结构化的 `Markdown`、`JSON` 结果。

- **输入**: PDF 文件或图片文件（如 PNG、JPG、JPEG、BMP、TIFF 等）
- **输出**: Markdown 文本、JSON 数据

## 技术实现

1. **开发框架**:
    - 基于 TypeScript 开发
    - 使用 MCP SDK: `@modelcontextprotocol/sdk`
    - 参考文档：https://modelcontextprotocol.io/docs/develop/build-server#typescript

2. **安装方式**:
    - 通过 npx 安装和使用
    - 支持全局安装

3. **凭证**:
    - 默认走浏览器授权：`login` 工具返回链接和验证码，后台轮询，用户同意后会话存入系统凭据库
    - 也支持环境变量 `SOMARK_API_KEY`
    - 登录和 API Key 同时存在时，用配置时间更晚的那一种

4. **三档**（`src/tiers.ts`，与 CLI 的 `somark use` 一致）。只有一组配置：地址 `SOMARK_API_BASE_URL`、Key `SOMARK_API_KEY`，和 1.0 相同，档位由地址决定:
    - 没设或官方地址：`auto`，官方 API，用登录或 `SOMARK_API_KEY`
    - 免费档地址（`free-oxr.somark.cn` 或 `.ai`）：`oxr`，不带任何凭证。单文件 10 MB、20 页，只收 8 种格式；PDF 页数数不出来时拒绝上传
    - 其他地址：`private`，私有化部署，带 `SOMARK_API_KEY`（设了的话）
    - `SOMARK_API_KEY` 属于 `SOMARK_API_BASE_URL`，只发往这个地址：配在私有地址或免费档旁边时不会发往官网；登录不发往免费档和私有化部署
    - `use_mode`、`login`、`set_api_key` 在内存里整对替换地址和 Key（先删后写），重启失效：
        - `use_mode` 换到的地址不带 Key，除非就是 `SOMARK_API_BASE_URL`（这时 `SOMARK_API_KEY` 跟着回来）。`set_api_key` 设的 Key 在下一次切换时丢掉
        - `oxr` 按站点选地址：`SOMARK_API_BASE_URL`、登录或本机语言指向 somark.ai 时用 `.ai`，否则 `.cn`
        - `login` 切回 `auto`；`set_api_key` 只换 Key、保留地址（私有部署时 Key 发往它，和 1.0 一样；免费档时换成官方 API）；`logout` 丢掉内存里的这一对，回到客户端配置
    - 登录所在的地址（含 `SOMARK_AUTH_ORIGIN`）算官方 API，不能当私有地址

## 授权的安全边界

`src/auth/` 与 `somark-js/src/auth/` 保持逐字节一致，改动时两边都要改（`pnpm test:auth` 会比对）。它只能依赖 Node 内置模块和 `@napi-rs/keyring`，不能写 stdout：stdout 是 MCP 协议通道。

- 令牌明文只进系统凭据库。禁止写入文件、环境变量、日志、工具返回值和进程参数。凭据库不可用时 `login` 失败并提示改用 `SOMARK_API_KEY`，不降级成明文
- `device_code` 只留在进程内存里
- 一次请求只带一种凭证，不同时放 `api_key` 和 `Authorization`
- Bearer 令牌只发往登录时后端返回的地址，不跟随重定向
- 授权页的主机必须等于本次授权域且为 https。`SOMARK_AUTH_ORIGIN` 只允许 https，或回环上的 http
- 后端 `/api/v2/integration_auth/requests` 只接受 `client_id`、`authorization_mode`、`device_label`、`device_id` 四个字段，多一个字段返回 400。还没升级的后端不认 `device_id`，返回 400 时去掉它重发一次
- `device_id` 是首次登录时生成的随机编号，存在 `~/.somark/somark-mcp.json`，不含机器信息。后端据此认出同一台设备重新登录，原地覆盖原有授权，`session_id` 不变；这种情况下不再撤销旧会话
- `set_api_key` 用于官方 API 时，先撤销本机的浏览器登录，再设置 Key；用于私有部署时不动登录
- 不要引导用户把 Key 或令牌粘贴到对话里

应用编号默认是 `somark-mcp`，需要在后端登记后才能授权；可用 `SOMARK_CLIENT_ID` 覆盖。

## 参考文档

- MCP 开发文档: https://modelcontextprotocol.io/docs/develop/build-server#typescript
- SoMark API 文档:
  - 中国大陆: https://docs.somark.cn/api-reference/
  - 中国大陆以外（含中国台湾、中国香港、中国澳门）: https://docs.somark.ai/api-reference/
- API Key 获取:
  - 中国大陆: https://somark.cn/workbench/apikey
  - 中国大陆以外（含中国台湾、中国香港、中国澳门）: https://somark.ai/workbench/apikey
- 购买 API 套餐:
  - 中国大陆: https://somark.cn/workbench/purchase
  - 全球: https://somark.ai/studio/purchase

## 工具说明

### login / auth_status / logout

浏览器登录、查询状态、退出登录。工具调用不能一直等用户操作，所以 `login` 立即返回，`auth_status` 用 `wait_seconds` 等待结果。

### get_usage

调用 `/usage`，返回账户剩余页数和各项目已用页数。结果包含账户下所有项目名称，只在用户询问时调用。

### set_api_key / check_api_key

`set_api_key` 在进程内存里换掉当前的 Key，地址不变，只在用户主动要求时使用。`check_api_key` 是 `auth_status` 的旧名称。

### use_mode

切换档位（`auto` / `oxr` / `private`），`base_url` 只用于 `private`。只在用户明确要求时调用：档位决定文件上传到哪里。免费档没有 `/usage`，`get_usage` 直接报错。

### extract_document

解析文档工具，对接 `/parse/sync` 接口。

**参数**:

- `file_path` (必填): 文件的绝对路径
- `output_formats` (可选): 输出格式列表，可选值为 `"markdown"`、`"json"`。不允许重复值。
- `element_formats` (可选): 元素渲染格式配置
    - `image`: `"url"` | `"base64"` | `"none"`，默认 `"url"`
    - `formula`: `"latex"` | `"mathml"` | `"ascii"`，默认 `"latex"`
    - `table`: `"html"` | `"markdown"` | `"image"`，默认 `"html"`
    - `cs`: `"image"`，默认 `"image"`
- `feature_config` (可选): 提取选项配置
    - `enable_text_cross_page`: boolean，默认 `false`
    - `enable_table_cross_page`: boolean，默认 `false`
    - `enable_title_level_recognition`: boolean，默认 `false`
    - `enable_inline_image`: boolean，默认 `true`
    - `enable_table_image`: boolean，默认 `true`
    - `enable_image_understanding`: boolean，默认 `true`
    - `keep_header_footer`: boolean，默认 `false`

**支持的文件格式**:

- PDF (.pdf)
- PNG (.png)
- JPEG (.jpg, .jpeg)
- BMP (.bmp, .dib)
- TIFF (.tiff, .tif)
- JPEG 2000 (.jp2)
- Portable Pixmap (.ppm)
- Portable Graymap (.pgm)
- Portable Bitmap (.pbm)
- GIF (.gif)
- HEIC (.heic)
- HEIF (.heif)
- WebP (.webp)
- X PixMap (.xpm)
- Targa (.tga)
- DirectDraw Surface (.dds)
- X BitMap (.xbm)

## 开发注意事项

1. 文件上传使用 FormData 格式
2. 需要妥善处理文件读取和二进制数据传输
3. 错误处理要清晰，包括：
    - 文件不存在
    - 文件格式不支持
    - 未登录且没有 API Key
    - 登录会话失效
    - API 请求失败

## 未来扩展

目前只实现了文档解析功能（`/parse/sync`），其他功能暂未对接。
