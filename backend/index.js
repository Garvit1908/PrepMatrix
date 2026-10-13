const express=require("express");
const app=express();
require("dotenv").config();
const dbconnect=require("./config/db");

const PORT=process.env.PORT||4000;


const cors = require("cors");
const cookieParser = require("cookie-parser");

app.use(cors({
    origin: process.env.CLIENT_URL || "http://localhost:5173",
    credentials: true
}));
app.use(express.json());
app.use(cookieParser());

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





dbconnect()
.then(()=>{
    app.listen(PORT,()=>{
        console.log(`server is listening at ${PORT}`);
    });
})
.catch((err)=>{
    console.error(`MongoDB connection error on startup: ${err.message}`);
    console.warn(`Tip: If using MongoDB Atlas, make sure your IP is whitelisted (Network Access -> Add 0.0.0.0/0 or current IP).`);
    app.listen(PORT,()=>{
        console.log(`server is listening at ${PORT} (Database pending connection)`);
    });
});