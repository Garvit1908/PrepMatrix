const http = require("http");
const express = require("express");
const mongoose = require("mongoose");
const app = express();
const server = http.createServer(app);
require("dotenv").config();
const dbconnect = require("./config/db");
const { attachLiveInterviewWS } = require("./services/liveInterview.service");

const PORT = process.env.PORT || 4000;

// Trust first reverse proxy (Render, Railway, Vercel, Cloudflare) so req.ip and req.protocol work properly
app.set("trust proxy", 1);

const cors = require("cors");
const cookieParser = require("cookie-parser");

// Support comma-separated CLIENT_URL origins and strip trailing slashes
const allowedOrigins = (process.env.CLIENT_URL || "http://localhost:5173")
    .split(",")
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean);

app.use(cors({
    origin: (origin, callback) => {
        // Allow non-browser requests (health checks, curl, server-to-server)
        if (!origin) return callback(null, true);
        const normalizedOrigin = origin.replace(/\/+$/, "");
        if (allowedOrigins.includes(normalizedOrigin)) {
            return callback(null, true);
        }
        return callback(new Error(`CORS blocked for origin: ${origin}`));
    },
    credentials: true
}));
app.use(express.json({ limit: "2mb" }));
app.use(cookieParser());

// Health check endpoints for cloud deployment platforms (Render, Railway, etc.)
app.get("/", (req, res) => {
    return res.status(200).json({
        success: true,
        service: "PrepMatrix API",
        status: "ok"
    });
});

app.get("/health", (req, res) => {
    const dbConnected = mongoose.connection.readyState === 1;
    return res.status(200).json({
        success: true,
        status: "ok",
        database: dbConnected ? "connected" : "disconnected"
    });
});

// Anti-Cache Headers: Prevent browser bfcache and disk cache from persisting sensitive user data after logout
app.use((req, res, next) => {
    res.set("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
    res.set("Pragma", "no-cache");
    res.set("Expires", "0");
    next();
});

const authRouter = require("./routes/auth.route");
app.use("/api/v1/auth", authRouter);

const resumeRouter = require("./routes/resume.route");
app.use("/api/v1/resume", resumeRouter);

const interviewRouter = require("./routes/interview.route");
app.use("/api/v1/interview", interviewRouter);

const repositoryRouter = require("./routes/repository.route");
app.use("/api/v1/repositories", repositoryRouter);


// Centralized Global Error Handler (Express Safety Net: prevents internal leaks in production)
app.use((err, req, res, next) => {
    console.error("Unhandled Server Error:", err);
    return res.status(err.status || 500).json({
        success: false,
        message: process.env.NODE_ENV === "production" 
            ? "Internal server error" 
            : (err.message || "Internal server error")
    });
});





attachLiveInterviewWS(server);

dbconnect()
.then(()=>{
    server.listen(PORT,()=>{
        console.log(`server is listening at ${PORT} (HTTP + Live Voice WS)`);
    });
})
.catch((err)=>{
    console.error(`MongoDB connection error on startup: ${err.message}`);
    console.warn(`Tip: If using MongoDB Atlas, make sure your IP is whitelisted (Network Access -> Add 0.0.0.0/0 or current IP).`);
    server.listen(PORT,()=>{
        console.log(`server is listening at ${PORT} (Database pending connection)`);
    });
});