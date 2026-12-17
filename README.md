# SoMark MCP Server

[English](README.md) | [中文](README_CN.md)

A [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) server for **SoMark's document parsing API**. It parses PDF and image files into Markdown, JSON format with high accuracy.

## Quick Start

**1. Add the following to your MCP client configuration** (Claude Desktop, VS Code, Cursor, etc.):

```json
{
    "mcpServers": {
        "somark": {
            "command": "npx",
            "args": ["-y", "somark-mcp"]
        }
    }
}
```

**2. Log in.** Ask your AI assistant to log in to SoMark, or just ask it to parse a file. It opens the authorization page in your browser and shows you a code. Check that the page shows the same code, choose a project and approve.

**3. Done!** Ask your AI assistant to parse any PDF or image file. One login lasts up to 30 days.

Buy an API plan: [somark.cn/workbench/purchase](https://somark.cn/workbench/purchase) (mainland China) or [somark.ai/studio/purchase](https://somark.ai/studio/purchase) (global).

## Login and Credentials

- Your session is stored in the system credential store (Windows Credential Manager, macOS Keychain, Linux Secret Service). It is never written to a file, a log or the chat.
- The session is only sent to the SoMark address you logged in to.
- The site follows `SOMARK_API_BASE_URL` when it is set, otherwise the machine's language (Chinese: somark.cn; otherwise somark.ai). Ask your assistant to log in to the other one to override it.
- Your assistant should never ask you to paste a key or a token into the chat.

**Using an API key instead.** On a machine without a credential store (a container, for example), set `SOMARK_API_KEY` in the MCP client configuration. Get a key at [somark.cn/workbench/apikey](https://somark.cn/workbench/apikey) (mainland China) or [somark.ai/workbench/apikey](https://somark.ai/workbench/apikey) (outside mainland China, including Taiwan, China; Hong Kong, China; Macau, China).

```json
"env": {
    "SOMARK_API_KEY": "your-api-key-here",
    "SOMARK_API_BASE_URL": "https://somark.cn/api/v1"
}
```

When both a login and an API key are present, the one configured later is used. `auth_status` tells you which.

## API Base URL Configuration

You only need this with an API key, or to pin the region: a login already knows its own address. Set the `SOMARK_API_BASE_URL` environment variable to choose the server region:

| Region                                                            | `SOMARK_API_BASE_URL`                |
| ----------------------------------------------------------------- | ------------------------------------ |
| Mainland China (default with an API key)                          | `https://somark.cn/api/v1`           |
| Outside mainland China (including Taiwan, China; Hong Kong, China; Macau, China) | `https://somark.ai/api/v1`           |

Related addresses for each region:

| Domain        | API Base               | Web                      | Docs                         | Purchase                                    |
| ------------- | ---------------------- | ------------------------ | ---------------------------- | ------------------------------------------- |
| `somark.cn`   | `https://somark.cn/api/v1` | `https://somark.cn`  | `https://docs.somark.cn`  | [somark.cn/workbench/purchase](https://somark.cn/workbench/purchase) |
| `somark.ai`   | `https://somark.ai/api/v1` | `https://somark.ai`  | `https://docs.somark.ai`  | [somark.ai/studio/purchase](https://somark.ai/studio/purchase) |

## Free Tier and Private Deployments

Documents go to one of three tiers, as with `somark use` in the SoMark CLI. There is one address and one key, `SOMARK_API_BASE_URL` and `SOMARK_API_KEY`, and the address decides the tier:

| `SOMARK_API_BASE_URL`                        | Where documents go          | Credential                                          |
| -------------------------------------------- | --------------------------- | --------------------------------------------------- |
| Not set, or an official SoMark address       | The official SoMark API     | The login or `SOMARK_API_KEY`                       |
| `https://free-oxr.somark.cn/api/v1` (or `.ai`) | The free tier             | None. Up to 10 MB and 20 pages per file; PDF, PNG, JPG, JPEG, BMP, TIF, TIFF and WebP only |
| Any other address                            | Your private deployment     | `SOMARK_API_KEY`, if the deployment needs one       |

```json
"env": {
    "SOMARK_API_BASE_URL": "https://your-host/api/v1",
    "SOMARK_API_KEY": "your-private-key"
}
```

`SOMARK_API_KEY` belongs to `SOMARK_API_BASE_URL` and goes only there: set next to a private deployment it never reaches the official API, and the login never goes to the free tier or a private deployment. You can also ask your assistant to switch tiers until the server restarts (the `use_mode` tool). A switch replaces the address and the key together: an address chosen there gets no key unless it is `SOMARK_API_BASE_URL`, and a key set with `set_api_key` is dropped by the next switch. Logging in switches back to the official API, also until the server restarts; logging out goes back to the client configuration. These are the same two variables as SoMark MCP 1.0, so earlier setups keep working.

## Available Tools

### `login`

Log in through the browser. Returns the link and the verification code right away; the login completes in the background once you approve.

| Parameter      | Type             | Required | Default           | Description                                                         |
| -------------- | ---------------- | -------- | ----------------- | ------------------------------------------------------------------- |
| `region`       | `"cn" \| "ai"`   | No       | See above         | SoMark site: `cn` (somark.cn) or `ai` (somark.ai)                   |
| `open_browser` | boolean          | No       | `true`            | Open the page in the browser of the machine this server runs on     |
| `device_label` | string           | No       | The machine's name | Name shown in your SoMark authorization list                        |

### `auth_status`

Report which credential will be used: a login, an API key, or none.

| Parameter      | Type   | Required | Default | Description                                              |
| -------------- | ------ | -------- | ------- | -------------------------------------------------------- |
| `wait_seconds` | number | No       | `0`     | How long to wait for a pending login to complete (max 45) |

### `logout`

Revoke the login of this machine and delete it from the system credential store. A tier or key chosen while the server runs is dropped: the client configuration applies again.

### `check_api_key`

Earlier name of `auth_status`, kept for compatibility.

### `get_usage`

Remaining pages of the account and pages used per project. Optional: `project_id`, `start_date`, `end_date` (YYYY-MM-DD); these filter used pages only.

### `set_api_key`

Use an API key until the server restarts, in place of the key in effect. With a private deployment in effect, the key goes to it, as in SoMark MCP 1.0; otherwise it is for the official API and replaces the browser login. Prefer `login`, or `SOMARK_API_KEY` in the client configuration: a key given to this tool passes through the chat.

| Parameter | Type   | Required | Description         |
| --------- | ------ | -------- | ------------------- |
| `api_key` | string | Yes      | Your SoMark API key |

### `use_mode`

Choose the tier until the server restarts. The assistant calls it only when you ask to switch.

| Parameter  | Type                             | Required | Description                                                                 |
| ---------- | -------------------------------- | -------- | --------------------------------------------------------------------------- |
| `mode`     | `"auto" \| "oxr" \| "private"`   | Yes      | The tier                                                                    |
| `base_url` | string                           | No       | Only for `private`: the deployment's API address. Default `SOMARK_API_BASE_URL` when it is a private deployment |

`oxr` uses the free tier of your site: `free-oxr.somark.ai` when `SOMARK_API_BASE_URL`, the login or your language points to somark.ai, else `free-oxr.somark.cn`.

### `extract_document`

Parse PDF or image files (PNG, JPG, JPEG, BMP, TIFF, JP2, DIB, PPM, PGM, PBM, GIF, HEIC, HEIF, WebP, XPM, TGA, DDS, XBM) into `markdown`, `json` format.

| Parameter         | Type                          | Required | Default              | Description                                                                           |
| ----------------- | ----------------------------- | -------- | -------------------- | ------------------------------------------------------------------------------------- |
| `file_path`       | string                        | Yes      | —                    | Absolute path to the PDF or image file                                                |
| `output_formats`  | `Array<"json" \| "markdown">` | No       | ["json", "markdown"] | Output formats. Allowed values: `json`, `markdown`. Duplicate values are not allowed. |
| `element_formats` | object                        | No       | See below            | Element rendering formats.                                                            |
| `feature_config`  | object                        | No       | See below            | Extraction options.                                                                   |

**`element_formats` fields:**

- `image`: `"url" | "base64" | "none"`, default `url`
- `formula`: `"latex" | "mathml" | "ascii"`, default `latex`
- `table`: `"html" | "markdown" | "image"`, default `html`
- `cs`: `"image"`, default `image`

**`feature_config` fields:**

- `enable_text_cross_page`: boolean, default `false`
- `enable_table_cross_page`: boolean, default `false`
- `enable_title_level_recognition`: boolean, default `false`
- `enable_inline_image`: boolean, default `true`
- `enable_table_image`: boolean, default `true`
- `enable_image_understanding`: boolean, default `true`
- `keep_header_footer`: boolean, default `false`

**Supported file formats:**

- PDF (`.pdf`)
- PNG (`.png`)
- JPEG (`.jpg`, `.jpeg`)
- BMP (`.bmp`, `.dib`)
- TIFF (`.tiff`, `.tif`)
- JPEG 2000 (`.jp2`)
- Portable Pixmap (`.ppm`)
- Portable Graymap (`.pgm`)
- Portable Bitmap (`.pbm`)
- GIF (`.gif`)
- HEIC (`.heic`)
- HEIF (`.heif`)
- WebP (`.webp`)
- X PixMap (`.xpm`)
- Targa (`.tga`)
- DirectDraw Surface (`.dds`)
- X BitMap (`.xbm`)

**Example usage:**

```json
// Parse a PDF to Markdown
{
  "file_path": "/path/to/document.pdf",
  "output_formats": ["markdown"]
}

// Parse an image to JSON
{
  "file_path": "/path/to/image.png",
  "output_formats": ["json"]
}
```

## Development

```bash
pnpm install          # Install dependencies
pnpm build            # Build the project
pnpm exec tsc --noEmit  # Type check
```

### Testing

```bash
pnpm test:auth        # Login and credential tests (offline)
pnpm test             # Full MCP server test (needs SOMARK_API_KEY)
pnpm test:api         # API connection test
```

## Troubleshooting

| Problem                  | Solution                                                                                                            |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| "Not logged in to SoMark" | Ask your assistant to log in, or add `SOMARK_API_KEY` to your MCP client config                                    |
| "The system credential store is unavailable" | Use `SOMARK_API_KEY` instead. Logins are never stored in plain files                             |
| Connection issues        | Check that [somark.cn](https://somark.cn) / [somark.ai](https://somark.ai) (depending on region) is accessible. Set `SOMARK_API_BASE_URL=https://somark.ai/api/v1` for outside mainland China (including Taiwan, China; Hong Kong, China; Macau, China). |
| Unsupported file format  | Supports PDF, PNG, JPG, JPEG, BMP, TIFF, JP2, DIB, PPM, PGM, PBM, GIF, HEIC, HEIF, WebP, XPM, TGA, DDS, XBM formats |

## License

ISC
