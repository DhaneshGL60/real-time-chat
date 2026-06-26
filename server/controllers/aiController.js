const { GoogleGenerativeAI } = require('@google/generative-ai');
const { Chroma } = require('chromadb');
const { PDFLoader } = require('langchain/document_loaders/fs/pdf');
const { TextSplitter } = require('langchain/text_splitter');
const fs = require('fs');
const path = require('path');

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
const model = genAI.getGenerativeModel({ model: "gemini-1.5-flash" });

// Simple in-memory + Chroma setup (persistent)
let vectorStore = null;

async function initVectorStore() {
  if (!vectorStore) {
    vectorStore = new Chroma({
      collectionName: "chat_docs",
      embeddingFunction: async (texts) => {
        // Use Gemini embeddings
        const result = await model.embedContent(texts);
        return result.embedding;
      }
    });
  }
  return vectorStore;
}

exports.uploadDocument = async (req, res) => {
  try {
    const file = req.file;
    if (!file) return res.status(400).json({ error: "No file" });

    await initVectorStore();

    let docs;
    if (file.mimetype === 'application/pdf') {
      const loader = new PDFLoader(file.path);
      docs = await loader.load();
    } else {
      // Handle text/docx etc.
      const text = fs.readFileSync(file.path, 'utf8');
      docs = [{ pageContent: text }];
    }

    // Split
    const splitter = new TextSplitter({ chunkSize: 1000, chunkOverlap: 200 });
    const chunks = await splitter.splitDocuments(docs);

    await vectorStore.addDocuments(chunks);

    res.json({ success: true, message: "Document processed" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

exports.chatWithAI = async (req, res) => {
  try {
    const { message } = req.body;
    await initVectorStore();

    // Retrieve relevant docs
    const relevantDocs = await vectorStore.similaritySearch(message, 4);

    const context = relevantDocs.map(doc => doc.pageContent).join('\n\n');

    const prompt = `Context: ${context}\n\nQuestion: ${message}\nAnswer based only on context:`;

    const result = await model.generateContent(prompt);
    const response = result.response.text();

    res.json({ reply: response });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};
