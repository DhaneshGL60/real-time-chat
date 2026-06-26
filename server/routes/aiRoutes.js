import express from "express";
import multer from "multer";
import { uploadDocument, chatWithAI } from "../controllers/aiController.js";

const router = express.Router();

const upload = multer({ dest: "uploads/" });

router.post("/upload", upload.single("document"), uploadDocument);
router.post("/chat", chatWithAI);

export default router;
