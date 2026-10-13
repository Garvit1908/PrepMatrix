const express = require("express");
const router = express.Router();
const verifytoken = require("../middleware/auth.middleware");
const {
    startInterview,
    submitAnswer,
    getInterviewSession,
    getMyInterviews,
    deleteInterview
} = require("../controllers/interview.controller");

// All interview routes require verified authentication
router.post("/start", verifytoken, startInterview);
router.post("/submit-answer", verifytoken, submitAnswer);
router.get("/my-interviews", verifytoken, getMyInterviews);
router.get("/:id", verifytoken, getInterviewSession);
router.delete("/:id", verifytoken, deleteInterview);

module.exports = router;

