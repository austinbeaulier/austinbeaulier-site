// Karaoke song search for /karaoke/, through the official YouTube Data API.
// Optional: set YOUTUBE_API_KEY in the Vercel project. Without it this answers 501
// and the page falls back to its songbook plus pasted YouTube links.
//
// GET /api/karaoke-search?q=africa -> { items: [{ id, title, channel }] }

const ENTITIES = { "&amp;": "&", "&quot;": '"', "&#39;": "'", "&lt;": "<", "&gt;": ">" };

module.exports = async (req, res) => {
  const key = process.env.YOUTUBE_API_KEY;
  if (!key) return res.status(501).json({ error: "search is not set up" });
  const q = String(req.query.q || "").trim().slice(0, 80);
  if (q.length < 2) return res.status(400).json({ error: "missing q" });
  const params = new URLSearchParams({ part: "snippet", type: "video", videoEmbeddable: "true", videoSyndicated: "true", maxResults: "8", safeSearch: "none", q: `${q} karaoke`, key });
  try {
    const r = await fetch(`https://www.googleapis.com/youtube/v3/search?${params}`);
    if (!r.ok) return res.status(502).json({ error: "youtube search failed" });
    const data = await r.json();
    // Each search costs quota, so let Vercel reuse answers for a day.
    res.setHeader("Cache-Control", "public, s-maxage=86400");
    return res.status(200).json({
      items: (data.items || []).map(x => ({
        id: x.id.videoId,
        title: x.snippet.title.replace(/&(amp|quot|#39|lt|gt);/g, m => ENTITIES[m]),
        channel: x.snippet.channelTitle,
      })),
    });
  } catch {
    return res.status(502).json({ error: "youtube search failed" });
  }
};
