require("dotenv").config();
const { GoogleGenerativeAIEmbeddings } = require("@langchain/google-genai");
const { QdrantVectorStore } = require("@langchain/qdrant");
const { Document } = require("@langchain/core/documents");

const QDRANT_URL = process.env.QDRANT_URL || "http://localhost:6333";
const COLLECTION_NAME = "prepmatrix_resumes";

// Lazy-initialized Embeddings Client
function getEmbeddings() {
    return new GoogleGenerativeAIEmbeddings({
        apiKey: process.env.GEMINI_API_KEY,
        modelName: "gemini-embedding-001"
    });
}

/**
 * Ingest candidate's resume projects & experience into Qdrant Vector Store
 * @param {string} resumeId 
 * @param {object} parsedData 
 * @param {string} rawText 
 */
async function indexResumeProjects(resumeId, parsedData, rawText = "") {
    try {
        const docs = [];
        const rId = resumeId.toString();

        // 1. Chunk Projects specifically
        if (parsedData?.projects && Array.isArray(parsedData.projects)) {
            parsedData.projects.forEach((proj, idx) => {
                if (proj.title || proj.description) {
                    const content = [
                        `Section: Technical Project`,
                        `Project Title: ${proj.title || "Untitled Project"}`,
                        `Tech Stack: ${Array.isArray(proj.techStack) ? proj.techStack.join(", ") : (proj.techStack || "Not specified")}`,
                        `Architectural Description: ${proj.description || ""}`
                    ].join("\n");

                    docs.push(new Document({
                        pageContent: content,
                        metadata: {
                            resumeId: rId,
                            type: "project",
                            title: proj.title || `Project-${idx + 1}`
                        }
                    }));
                }
            });
        }

        // 2. Chunk Professional Experience
        if (parsedData?.experience && Array.isArray(parsedData.experience)) {
            parsedData.experience.forEach((exp, idx) => {
                if (exp.company || exp.title) {
                    const content = [
                        `Section: Work Experience`,
                        `Role: ${exp.title || "Software Engineer"} at ${exp.company || "Company"}`,
                        `Duration: ${exp.duration || "N/A"}`,
                        `Responsibilities & Impact: ${exp.description || ""}`
                    ].join("\n");

                    docs.push(new Document({
                        pageContent: content,
                        metadata: {
                            resumeId: rId,
                            type: "experience",
                            title: `${exp.title} @ ${exp.company}`
                        }
                    }));
                }
            });
        }

        // 3. Fallback: If no structured projects/experience found, chunk raw text
        if (docs.length === 0 && rawText.trim()) {
            docs.push(new Document({
                pageContent: rawText.slice(0, 2000),
                metadata: {
                    resumeId: rId,
                    type: "raw_profile",
                    title: "Resume Overview"
                }
            }));
        }

        if (docs.length === 0) {
            console.warn(`[Qdrant] No documents generated for resume ${rId}`);
            return false;
        }

        const embeddings = getEmbeddings();

        // Load into Qdrant Collection
        await QdrantVectorStore.fromDocuments(docs, embeddings, {
            url: QDRANT_URL,
            collectionName: COLLECTION_NAME
        });

        console.log(`✅ [Qdrant] Successfully indexed ${docs.length} resume chunks for resume: ${rId}`);
        return true;

    } catch (err) {
        console.warn(`⚠️ [Qdrant Ingest Warning] Failed to index into Qdrant (${err.message}). Falling back to in-memory parsedData.`);
        return false;
    }
}

/**
 * Retrieve relevant project details for the candidate's target question
 * @param {string} resumeId 
 * @param {string} query 
 * @param {object} parsedDataFallback 
 * @param {number} k 
 */
async function retrieveProjectContext(resumeId, query = "technical projects", parsedDataFallback = null, k = 2) {
    const rId = resumeId.toString();

    try {
        const embeddings = getEmbeddings();
        const vectorStore = await QdrantVectorStore.fromExistingCollection(embeddings, {
            url: QDRANT_URL,
            collectionName: COLLECTION_NAME
        });

        // Similarity search with top-k results
        const results = await vectorStore.similaritySearch(query, k * 2);

        // Filter results specifically belonging to this candidate's resume
        const candidateDocs = results.filter(doc => doc.metadata?.resumeId === rId).slice(0, k);

        if (candidateDocs.length > 0) {
            return candidateDocs.map(doc => doc.pageContent).join("\n\n---\n\n");
        }
    } catch (err) {
        console.warn(`⚠️ [Qdrant Retrieval Notice] Vector search unavailable (${err.message}). Using parsedData fallback.`);
    }

    // High-trust Fallback: Use parsedData if Qdrant is offline
    if (parsedDataFallback?.projects?.length > 0) {
        const p = parsedDataFallback.projects[0];
        return `Project: ${p.title}\nTech Stack: ${Array.isArray(p.techStack) ? p.techStack.join(", ") : p.techStack}\nDescription: ${p.description}`;
    }

    return "Candidate has general full-stack engineering background.";
}

module.exports = {
    indexResumeProjects,
    retrieveProjectContext
};
