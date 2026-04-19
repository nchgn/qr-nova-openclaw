import QRCode from "qrcode";
import { Type } from "@sinclair/typebox";
import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";

type PluginConfig = {
  apiKey?: string;
  baseUrl?: string;
};

type DynamicQrParams = {
  name: string;
  url: string;
  fgColor?: string;
  bgColor?: string;
};

type StaticQrParams = {
  url: string;
  fgColor?: string;
  bgColor?: string;
};

type QrNovaCreateResponse = {
  data?: {
    id?: string;
    shortCode?: string | null;
  };
  error?: {
    code?: string;
    message?: string;
  };
  request_id?: string;
};

const DEFAULT_BASE_URL = "https://qrcodenova.com/api/v1";
const QR_NOVA_APP_URL = "https://qrcodenova.com";
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

function normalizeBaseUrl(baseUrl?: string) {
  return (baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, "");
}

function assertUrl(value: string) {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("URL must use http or https.");
    }
  } catch {
    throw new Error("URL must be a valid http or https URL.");
  }
}

function cleanColor(value: string | undefined, fallback: string) {
  if (!value) return fallback;
  if (!HEX_COLOR.test(value)) throw new Error("Colors must use #RRGGBB format.");
  return value;
}

async function renderSvg(url: string, fgColor?: string, bgColor?: string) {
  return QRCode.toString(url, {
    type: "svg",
    margin: 2,
    color: {
      dark: cleanColor(fgColor, "#111827"),
      light: cleanColor(bgColor, "#ffffff"),
    },
  });
}

export default definePluginEntry({
  id: "qr-nova",
  name: "QR Code Generator by QR Nova",
  description: "Generate static QR codes and dynamic QR Nova redirect codes.",
  register(api) {
    api.registerTool({
      name: "qr_nova_generate_static_qr",
      description: "Generate a static QR code SVG locally for a URL. No QR Nova API key required.",
      parameters: Type.Object({
        url: Type.String({ description: "Destination URL encoded directly in the QR code" }),
        fgColor: Type.Optional(Type.String({ description: "Foreground color as #RRGGBB" })),
        bgColor: Type.Optional(Type.String({ description: "Background color as #RRGGBB" })),
      }),
      async execute(_id, params: StaticQrParams) {
        assertUrl(params.url);
        const svg = await renderSvg(params.url, params.fgColor, params.bgColor);

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  type: "static",
                  url: params.url,
                  svg,
                },
                null,
                2,
              ),
            },
          ],
        };
      },
    });

    api.registerTool({
      name: "qr_nova_create_dynamic_qr",
      description: "Create a dynamic QR Nova code with editable destination, scan tracking, and permanent redirect URL.",
      parameters: Type.Object({
        name: Type.String({ description: "QR code name in QR Nova" }),
        url: Type.String({ description: "Destination URL for scans" }),
        fgColor: Type.Optional(Type.String({ description: "Foreground color as #RRGGBB" })),
        bgColor: Type.Optional(Type.String({ description: "Background color as #RRGGBB" })),
      }),
      async execute(_id, params: DynamicQrParams) {
        const config = (api.pluginConfig ?? {}) as PluginConfig;
        const apiKey = config.apiKey || process.env.QR_NOVA_API_KEY;

        if (!apiKey) {
          throw new Error("Set QR Nova apiKey in plugin config or QR_NOVA_API_KEY env var.");
        }

        assertUrl(params.url);

        const response = await fetch(`${normalizeBaseUrl(config.baseUrl)}/qr-codes`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            name: params.name,
            mode: "DYNAMIC",
            data: { url: params.url },
            style: {
              fgColor: cleanColor(params.fgColor, "#111827"),
              bgColor: cleanColor(params.bgColor, "#ffffff"),
            },
          }),
        });

        const body = (await response.json()) as QrNovaCreateResponse;
        if (!response.ok) {
          throw new Error(body.error?.message || `QR Nova API returned ${response.status}.`);
        }

        const shortCode = body.data?.shortCode;
        if (!body.data?.id || !shortCode) {
          throw new Error("QR Nova API did not return a dynamic QR short code.");
        }

        const redirectUrl = `${QR_NOVA_APP_URL}/r/${shortCode}`;
        const svg = await renderSvg(redirectUrl, params.fgColor, params.bgColor);

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  type: "dynamic",
                  id: body.data.id,
                  shortCode,
                  redirectUrl,
                  destinationUrl: params.url,
                  svg,
                  requestId: body.request_id,
                },
                null,
                2,
              ),
            },
          ],
        };
      },
    });
  },
});
