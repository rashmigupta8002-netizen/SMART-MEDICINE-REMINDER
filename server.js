// MediMate backend: Node.js + MongoDB
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { MongoClient, ObjectId } = require("mongodb");

// Optional .env file (used for a MongoDB Atlas connection string)
if (fs.existsSync(path.join(__dirname, ".env"))) process.loadEnvFile(path.join(__dirname, ".env"));
const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017";
const PORT = process.env.PORT || 3000;
const WEEK = 7 * 24 * 60 * 60 * 1000;
// Only these files are sent to the browser, so server.js and .env stay private
const FRONTEND = ["index.html", "style.css", "script.js", "lang.js", "sw.js"];
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8" };
let db;

// Passwords are never stored as plain text, only as a salted hash
const hash = (password, salt) => crypto.scryptSync(password, salt, 64).toString("hex");

function send(res, status, data, headers = {}) {
  res.writeHead(status, { "Content-Type": "application/json", ...headers });
  res.end(JSON.stringify(data));
}

async function readBody(req) {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 1e6) throw new Error("Request too large");
  }
  return JSON.parse(body || "{}");
}

const getToken = (req) => /(?:^|; )token=([a-f0-9]+)/.exec(req.headers.cookie || "")?.[1];

async function currentUser(req) {
  const token = getToken(req);
  const session = token && (await db.collection("sessions").findOne({ token }));
  if (!session || session.expires < Date.now()) return null;
  return db.collection("users").findOne({ _id: session.userId });
}

async function startSession(res, user) {
  const token = crypto.randomBytes(32).toString("hex");
  await db.collection("sessions").insertOne({ token, userId: user._id, expires: Date.now() + WEEK });
  send(res, 200, { name: user.name }, { "Set-Cookie": `token=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${WEEK / 1000}` });
}

async function register(req, res) {
  const body = await readBody(req);
  const name = String(body.name || "").trim();
  const age = Number(body.age);
  const email = String(body.email || "").trim().toLowerCase();
  const password = String(body.password || "");

  if (!name || !Number.isInteger(age) || age < 1 || age > 120) return send(res, 400, { error: "Enter a valid name and age" });
  if (!/^\S+@\S+\.\S+$/.test(email)) return send(res, 400, { error: "Enter a valid email" });
  if (password.length < 6) return send(res, 400, { error: "Password needs at least 6 characters" });
  if (await db.collection("users").findOne({ email })) return send(res, 409, { error: "Email already registered" });

  const salt = crypto.randomBytes(16).toString("hex");
  const user = { name, age, email, salt, passwordHash: hash(password, salt), createdAt: new Date() };
  const result = await db.collection("users").insertOne(user);
  await startSession(res, { ...user, _id: result.insertedId });
}

async function login(req, res) {
  const body = await readBody(req);
  const user = await db.collection("users").findOne({ email: String(body.email || "").trim().toLowerCase() });
  const ok = user && crypto.timingSafeEqual(Buffer.from(hash(String(body.password || ""), user.salt)), Buffer.from(user.passwordHash));
  if (!ok) return send(res, 401, { error: "Wrong email or password" });
  await startSession(res, user);
}

async function api(req, res, url) {
  // Accept only JSON for changes, so other websites cannot submit forms here
  if (req.method !== "GET" && !String(req.headers["content-type"]).startsWith("application/json")) {
    return send(res, 415, { error: "JSON required" });
  }
  if (url === "/api/register" && req.method === "POST") return register(req, res);
  if (url === "/api/login" && req.method === "POST") return login(req, res);

  const user = await currentUser(req);
  if (!user) return send(res, 401, { error: "Please log in" });

  if (url === "/api/logout" && req.method === "POST") {
    await db.collection("sessions").deleteOne({ token: getToken(req) });
    return send(res, 200, {}, { "Set-Cookie": "token=; Path=/; Max-Age=0" });
  }
  if (url === "/api/data" && req.method === "GET") {
    const data = await db.collection("patientdata").findOne({ userId: user._id });
    return send(res, 200, { user: { name: user.name, age: user.age, email: user.email }, data });
  }
  if (url === "/api/data" && req.method === "PUT") {
    const { medicines, history, profile, settings } = await readBody(req);
    if (!Array.isArray(medicines) || !Array.isArray(history)) return send(res, 400, { error: "Invalid data" });
    await db.collection("patientdata").updateOne(
      { userId: user._id },
      { $set: { patientName: user.name, medicines, history, profile, settings, updatedAt: new Date() } },
      { upsert: true }
    );
    return send(res, 200, {});
  }
  send(res, 404, { error: "Not found" });
}

function serveFile(res, url) {
  const name = url === "/" ? "index.html" : url.slice(1);
  if (!FRONTEND.includes(name)) return send(res, 404, { error: "Not found" });
  fs.readFile(path.join(__dirname, name), (error, content) => {
    if (error) return send(res, 404, { error: "Not found" });
    res.writeHead(200, { "Content-Type": TYPES[path.extname(name)] });
    res.end(content);
  });
}

async function start() {
  const client = new MongoClient(MONGO_URI, { serverSelectionTimeoutMS: 8000 });
  await client.connect();
  db = client.db("medimate");
  await db.collection("users").createIndex({ email: 1 }, { unique: true });
  console.log("Connected to MongoDB");

  http.createServer(async (req, res) => {
    try {
      const url = req.url.split("?")[0];
      if (url.startsWith("/api/")) await api(req, res, url);
      else serveFile(res, url);
    } catch (error) {
      console.error(error);
      send(res, 500, { error: "Server error" });
    }
  }).listen(PORT, () => console.log(`MediMate is running at http://localhost:${PORT}`));
}

start().catch((error) => {
  console.error("Could not connect to MongoDB:", error.message);
  process.exit(1);
});
