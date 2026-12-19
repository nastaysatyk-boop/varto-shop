const FEED_URL = "https://drops.in.ua/feed/235563f1cc070d84/all/prom.xml";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/feed-check") {
      try {
        const response = await fetch(FEED_URL);
        if (!response.ok) {
          return Response.json({ status: "error", message: "DROPS відповів: " + response.status }, { status: 502 });
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let xml = "";
        let offerEnd = -1;
        const limit = 8 * 1024 * 1024;

        while (xml.length < limit && offerEnd === -1) {
          const { value, done } = await reader.read();
          if (done) break;
          xml += decoder.decode(value, { stream: true });
          const start = xml.indexOf("<offer");
          if (start !== -1) {
            const end = xml.indexOf("</offer>", start);
            if (end !== -1) offerEnd = end + 8;
          }
        }

        await reader.cancel().catch(() => {});
        const offerStart = xml.indexOf("<offer");
        const firstOffer = offerStart !== -1 && offerEnd !== -1
          ? xml.slice(offerStart, offerEnd)
          : "";

        return Response.json({
          status: "ok",
          contentType: response.headers.get("content-type"),
          bytesRead: xml.length,
          foundOffer: Boolean(firstOffer),
          firstOffer: firstOffer.slice(0, 6000),
          note: firstOffer ? "Знайдено перший товар у прайсі." : "Не знайдено повний блок offer у перших 8 МБ XML."
        });
      } catch (error) {
        return Response.json({ status: "error", message: String(error?.message || error) }, { status: 500 });
      }
    }

    return env.ASSETS.fetch(request);
  }
};
