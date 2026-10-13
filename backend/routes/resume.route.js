const express = require("express");
const router = express.Router();

const verifytoken = require("../middleware/auth.middleware");
const upload = require("../middleware/multer");
const {
    uploadResume,
    getMyResumes,
    getResumeById,
    analyzeAtsScore,
    deleteResume
} = require("../controllers/resume.controller");

// All routes require authentication
router.post("/upload", verifytoken, upload.single("resume"), uploadResume);
router.get("/my-resumes", verifytoken, getMyResumes);
router.get("/:id", verifytoken, getResumeById);
router.post("/:id/ats-score", verifytoken, analyzeAtsScore);
router.delete("/:id", verifytoken, deleteResume);

module.exports = router;
