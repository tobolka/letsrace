import { ImageResponse } from "next/og";
import { posterAsset, wordmark } from "./early-bird-social-card";
import type { SocialDraft } from "@/lib/supabase/database.types";
import { localDate, socialItems, topics, type Topic } from "@/lib/admin/social";

export async function renderDraft(draft: SocialDraft) {
  const story = draft.format === "story";
  const height = story ? 1920 : 1350;
  const items = socialItems.parse(draft.items);
  const [lead, accent] = topics[draft.topic as Topic];
  const [photo, semibold, black] = await Promise.all(
    ["rider.jpg", "Geist-SemiBold.ttf", "Geist-Black.ttf"].map(posterAsset),
  );
  const hero = (story ? 830 : 555) + (3 - items.length) * 85;
  const footer = story ? 345 : 120;
  const row = (height - hero - footer) / items.length;
  return new ImageResponse(
    (
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          width: 1080,
          height,
          fontFamily: "Geist",
          fontWeight: 600,
          background: "#faf9f7",
          color: "#171717",
        }}
      >
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            height: hero,
            width: 1080,
            justifyContent: "space-between",
            padding: story ? "246px 56px 86px" : "54px 56px 70px",
            color: "white",
            background: "#141414",
            overflow: "hidden",
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- ImageResponse */}
          <img
            src={`data:image/jpeg;base64,${Buffer.from(photo).toString("base64")}`}
            alt=""
            width={1080}
            height={hero}
            style={{ position: "absolute", left: 0, top: 0, objectFit: "cover", objectPosition: "88% 50%" }}
          />
          <div
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              width: 1080,
              height: hero,
              backgroundImage: "linear-gradient(90deg,rgba(0,0,0,0.9),rgba(0,0,0,0.04))",
            }}
          />
          {/* eslint-disable-next-line @next/next/no-img-element -- ImageResponse */}
          <img alt="" src={wordmark} width={280} height={42} />
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "flex-start",
              fontSize: 102,
              letterSpacing: -4,
              fontWeight: 900,
              lineHeight: 1.04,
            }}
          >
            <span>{lead.toUpperCase()}</span>
            <div style={{ padding: "0 20px 10px", background: "#d71924", transform: "rotate(-2deg)" }}>
              {accent.toUpperCase()}
            </div>
          </div>
        </div>
        {items.map((item) => (
          <div
            key={item.slug}
            style={{
              display: "flex",
              height: row,
              alignItems: "center",
              margin: "0 52px",
              borderBottom: "2px solid #d5d4ce",
            }}
          >
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                width: 166,
                padding: "18px 0",
                background: "#171717",
                color: "white",
                borderRadius: 14,
              }}
            >
              <span style={{ fontSize: 24 }}>{item.deadline ? "CENA DO" : item.date.slice(0, 4)}</span>
              <span style={{ fontWeight: 900, fontSize: 39 }}>{localDate(item.deadline || item.date)}</span>
            </div>
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                padding: "0 24px",
                width: item.price ? 594 : 810,
              }}
            >
              <div
                style={{
                  fontSize: item.name.length > 42 ? 36 : 45,
                  letterSpacing: -1.6,
                  lineHeight: 1.08,
                  fontWeight: 900,
                  lineClamp: 2,
                  overflow: "hidden",
                }}
              >
                {item.name}
              </div>
              <div
                style={{
                  fontSize: 31,
                  marginTop: 8,
                  color: "#595853",
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {[item.deadline ? localDate(item.date) : "", item.discipline, item.place].filter(Boolean).join(" · ")}
              </div>
            </div>
            {item.price && (
              <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", width: 216 }}>
                <span style={{ fontSize: 42, color: "#d71924", fontWeight: 900 }}>{item.price}</span>
                <span style={{ fontSize: 28 }}>pak {item.next}</span>
              </div>
            )}
          </div>
        ))}
        <div
          style={{
            display: "flex",
            height: footer,
            padding: "32px 52px",
            background: "#171717",
            color: "white",
            justifyContent: "space-between",
            fontSize: 36,
          }}
        >
          <span>letsrace.cz</span>
          <span style={{ color: "#ff3841", fontWeight: 900 }}>{"/////"}</span>
        </div>
      </div>
    ),
    {
      width: 1080,
      height,
      fonts: [
        { name: "Geist", data: semibold, weight: 600 },
        { name: "Geist", data: black, weight: 900 },
      ],
      headers: { "Cache-Control": "private, no-store" },
    },
  );
}
