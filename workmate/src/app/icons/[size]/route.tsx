// PNG app icons generated at request time (cached): /icons/192, /icons/512, /icons/180, /icons/maskable-512
import { ImageResponse } from "next/og";

export const dynamic = "force-static";
export function generateStaticParams() {
  return [{ size: "180" }, { size: "192" }, { size: "512" }, { size: "maskable-512" }];
}

export async function GET(_req: Request, { params }: { params: Promise<{ size: string }> }) {
  const { size: raw } = await params;
  const maskable = raw.startsWith("maskable-");
  const size = Math.min(1024, Math.max(16, parseInt(raw.replace("maskable-", ""), 10) || 192));
  const pad = maskable ? size * 0.16 : 0;
  const inner = size - pad * 2;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${inner}" height="${inner}" viewBox="0 0 64 64"><path d="M14 20 L22 46 L32 26 L42 46 L50 20" fill="none" stroke="#ffffff" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="32" cy="26" r="3.2" fill="#3ddc84"/></svg>`;
  return new ImageResponse(
    (
      <div
        style={{
          width: size,
          height: size,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "linear-gradient(135deg, #2f8f5b 0%, #14482d 100%)",
          borderRadius: maskable || size >= 180 ? 0 : size * 0.22,
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`} width={inner} height={inner} alt="" />
      </div>
    ),
    { width: size, height: size },
  );
}
