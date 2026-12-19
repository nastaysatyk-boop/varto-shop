const FEED_URL = "https://drops.in.ua/feed/235563f1cc070d84/all/prom.xml";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/feed-check") {
      try {
        const response = await fetch(FEED_URL);

        if (!response.ok) {
          return new Response("Помилка отримання прайсу: " + response.status);
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let sample = "";

        while (sample.length < 5000) {
          const { value, done } = await reader.read();
          if (done) break;
          sample += decoder.decode(value, { stream: true });
        }

        await reader.cancel();

        return new Response(
          JSON.stringify({
            status: "ok",
            contentType: response.headers.get("content-type"),
            sample: sample.slice(0, 5000)
          }),
          { headers: { "Content-Type": "application/json; charset=utf-8" } }
        );
      } catch (error) {
        return new Response("Помилка: " + error.message, { status: 500 });
      }
    }

    return env.ASSETS.fetch(request);
  }
};
