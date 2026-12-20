const express = require("express");
const router = express.Router();
const verifytoken = require("../middleware/auth.middleware");
const { repoLimiter } = require("../middleware/rateLimiter.middleware");
const {
    connectRepository,
    listRepositories,
    getRepository,
    getRepositoryStatus,
    reindexRepository,
    deleteRepository
} = require("../controllers/repository.controller");

router.use(verifytoken);

router.post("/", repoLimiter, connectRepository);
router.get("/", listRepositories);
router.get("/:id", getRepository);
router.get("/:id/status", getRepositoryStatus);
router.post("/:id/reindex", repoLimiter, reindexRepository);
router.delete("/:id", deleteRepository);

module.exports = router;
