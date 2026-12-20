const express = require("express");
const router = express.Router();
const verifytoken = require("../middleware/auth.middleware");
const { interviewLimiter } = require("../middleware/rateLimiter.middleware");
const {
    startInterview,
    submitAnswer,
    retryEvaluation,
    getInterviewSession,
    getMyInterviews,
    deleteInterview
} = require("../controllers/interview.controller");

// All interview routes require verified authentication
router.post("/start", verifytoken, interviewLimiter, startInterview);
router.post("/submit-answer", verifytoken, interviewLimiter, submitAnswer);
router.post("/:id/retry-evaluation", verifytoken, interviewLimiter, retryEvaluation);
router.get("/my-interviews", verifytoken, getMyInterviews);
router.get("/:id", verifytoken, getInterviewSession);
router.delete("/:id", verifytoken, deleteInterview);

module.exports = router;

