const fs = require("fs");
const { SUPABASE_URL: url, SUPABASE_KEY: key } = process.env;
if (!url || !key) throw new Error("Faltan SUPABASE_URL o SUPABASE_KEY");
if (key.startsWith("sb_secret_")) throw new Error("Esa es la clave secreta");
fs.writeFileSync("config.js", `window.CONFIG = ${JSON.stringify({ url, key })};\n`);