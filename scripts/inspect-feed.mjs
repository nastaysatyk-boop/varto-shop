import sax from "sax";

const FEED_URL = "https://drops.in.ua/feed/235563f1cc070d84/all/prom.xml";
const response = await fetch(FEED_URL);
if (!response.ok || !response.body) throw new Error("Feed HTTP " + response.status);
const parser = sax.createStream(false, { trim: false, normalize: false });
let offer = null;
let field = null;
let count = 0;
let categories = 0;
parser.on("opentag", node => {
  const tag = String(node.name).toLowerCase();
  if (tag === "category") { categories++; return; }
  if (tag === "offer") { offer = { _attributes: node.attributes }; return; }
  if (offer && !field) {
    field = tag;
    if (offer[field] === undefined) offer[field] = "";
  }
});
parser.on("text", value => { if (offer && field) offer[field] += value; });
parser.on("cdata", value => { if (offer && field) offer[field] += value; });
parser.on("closetag", name => {
  const tag = String(name).toLowerCase();
  if (offer && tag === field) field = null;
  if (tag === "offer" && offer) {
    count++;
    if (count <= 5) {
      const keys = Object.keys(offer);
      console.log("SAMPLE", count, JSON.stringify({
        attrs: offer._attributes,
        keys,
        id: offer._attributes?.id,
        name: offer.name,
        name_ua: offer.name_ua,
        price: offer.price,
        stock_quantity: offer.stock_quantity,
        categoryid: offer.categoryid,
        categoryId: offer.categoryId,
        picture: offer.picture ? String(offer.picture).slice(0,100) : ""
      }));
    }
    offer = null;
  }
});
for await (const chunk of response.body) {
  parser.write(chunk.toString());
  if (count >= 5) break;
}
parser.end();
console.log("DIAGNOSTIC", JSON.stringify({offersRead:count,categoriesSeen:categories}));

// trigger safe feed diagnostics
