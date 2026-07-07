import express from 'express';
import path from 'path';
import fs from 'fs';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type } from '@google/genai';
import dotenv from 'dotenv';
import { DocumentItem, ChatSession, Quiz, UserStats, Message, Difficulty } from './src/types.js';

dotenv.config();

const app = express();
const PORT = 3000;

// Enable large payloads for document uploads
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

// Database directory & path setup
const DATA_DIR = path.join(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

// Initialize local database
function initDb() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_FILE)) {
    const initialDb = {
      documents: [],
      chats: [],
      quizzes: []
    };
    fs.writeFileSync(DB_FILE, JSON.stringify(initialDb, null, 2));
  }
}

initDb();

// Load / Save DB helpers
function loadDb(): { documents: DocumentItem[]; chats: ChatSession[]; quizzes: Quiz[] } {
  try {
    const data = fs.readFileSync(DB_FILE, 'utf8');
    return JSON.parse(data);
  } catch (err) {
    console.error('Failed to read db file, resetting database:', err);
    return { documents: [], chats: [], quizzes: [] };
  }
}

function saveDb(data: { documents: DocumentItem[]; chats: ChatSession[]; quizzes: Quiz[] }) {
  try {
    fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2));
  } catch (err) {
    console.error('Failed to write to db file:', err);
  }
}

// Initialize Gemini Client
let ai: GoogleGenAI | null = null;
function getGeminiClient(): GoogleGenAI {
  if (!ai) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      console.warn('GEMINI_API_KEY is not defined in environment. Gemini features will fail.');
    }
    ai = new GoogleGenAI({
      apiKey: apiKey || '',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        }
      }
    });
  }
  return ai;
}

// API Routes

// GET Stats
app.get('/api/stats', (req, res) => {
  try {
    const db = loadDb();
    const totalDocs = db.documents.length;
    const totalChats = db.chats.length;
    const completedQuizzes = db.quizzes.filter(q => q.score !== undefined);
    const totalQuizzes = completedQuizzes.length;
    
    let totalQuestions = 0;
    let totalCorrect = 0;
    completedQuizzes.forEach(q => {
      totalQuestions += q.questions.length;
      totalCorrect += q.score || 0;
    });

    const averageScore = totalQuestions > 0 ? Math.round((totalCorrect / totalQuestions) * 100) : 0;

    const stats: UserStats = {
      totalDocuments: totalDocs,
      totalChats: totalChats,
      totalQuizzes: totalQuizzes,
      totalQuestionsAnswered: totalQuestions,
      averageScore: averageScore
    };
    res.json(stats);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET Documents
app.get('/api/documents', (req, res) => {
  try {
    const db = loadDb();
    // Return documents (excluding giant raw content to keep payload lighter)
    const list = db.documents.map(d => ({
      id: d.id,
      title: d.title,
      type: d.type,
      size: d.size,
      uploadedAt: d.uploadedAt,
      hasSummary: !!d.summary
    }));
    res.json(list);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET Document Details (includes summary and quiz list)
app.get('/api/documents/:id', (req, res) => {
  try {
    const db = loadDb();
    const doc = db.documents.find(d => d.id === req.params.id);
    if (!doc) {
      return res.status(404).json({ error: 'Document not found' });
    }
    res.json(doc);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET Document Annotations
app.get('/api/documents/:id/annotations', (req, res) => {
  try {
    const db = loadDb();
    const doc = db.documents.find(d => d.id === req.params.id);
    if (!doc) {
      return res.status(404).json({ error: 'Document not found' });
    }
    res.json(doc.annotations || []);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// POST Save/Update Document Annotations
app.post('/api/documents/:id/annotations', (req, res) => {
  try {
    const { annotations } = req.body;
    if (!Array.isArray(annotations)) {
      return res.status(400).json({ error: 'Annotations must be an array' });
    }

    const db = loadDb();
    const docIndex = db.documents.findIndex(d => d.id === req.params.id);
    if (docIndex === -1) {
      return res.status(404).json({ error: 'Document not found' });
    }

    db.documents[docIndex].annotations = annotations;
    saveDb(db);
    res.json({ message: 'Annotations saved successfully', annotations });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// POST Synthesize Highlights into Study Guide
app.post('/api/documents/:id/synthesize-highlights', async (req, res) => {
  try {
    const { highlights } = req.body;
    if (!Array.isArray(highlights) || highlights.length === 0) {
      return res.status(400).json({ error: 'Please highlight some passages first.' });
    }

    const client = getGeminiClient();
    const highlightTexts = highlights.map((h: any) => `- [Page ${h.page}]: "${h.text}"`).join('\n');

    const prompt = `You are a professional research mentor and smart study companion.
The user has highlighted several passages from a document.
Please synthesize these highlights into a beautiful, cohesive, high-density study guide, categorized by key themes, core definitions, and action items.

Here are the user's raw highlights:
${highlightTexts}

Format your response in clean Markdown with professional headers, bullet points, and highlight takeaways. Avoid dry filler text, make it immediately useful and highly polished.`;

    const response = await client.models.generateContent({
      model: 'gemini-3.5-flash',
      contents: prompt
    });

    res.json({ synthesis: response.text || 'Failed to synthesize highlights.' });
  } catch (err: any) {
    console.error('Synthesis error:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET Document Pages (parsed text sections for reading and annotating)
app.get('/api/documents/:id/pages', async (req, res) => {
  try {
    const db = loadDb();
    const docIndex = db.documents.findIndex(d => d.id === req.params.id);
    if (docIndex === -1) {
      return res.status(404).json({ error: 'Document not found' });
    }

    const doc = db.documents[docIndex];

    // Check if pages are already cached
    if ((doc as any).pages && (doc as any).pages.length > 0) {
      return res.json((doc as any).pages);
    }

    if (doc.type === 'pdf') {
      const client = getGeminiClient();
      const contents = [
        {
          inlineData: {
            mimeType: 'application/pdf',
            data: doc.content // base64 string
          }
        },
        'Extract the full readable text content of this PDF, page by page. Break it down into discrete pages of logical length so the user can read and annotate it easily.'
      ];

      const response = await client.models.generateContent({
        model: 'gemini-3.5-flash',
        contents: contents,
        config: {
          systemInstruction: `You are an expert document reading agent. Your task is to extract all readable text from the provided PDF, organizing it page-by-page.
Return your response ONLY in JSON format with a "pages" array containing objects with:
- pageNumber: an integer starting from 1
- title: a short descriptive section or page heading
- content: the readable text content of that page, complete and formatted cleanly. Do not summarize or omit paragraphs, represent the actual PDF text content.`,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              pages: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    pageNumber: { type: Type.INTEGER },
                    title: { type: Type.STRING },
                    content: { type: Type.STRING }
                  },
                  required: ['pageNumber', 'title', 'content']
                }
              }
            },
            required: ['pages']
          }
        }
      });

      const text = response.text;
      if (!text) {
        throw new Error('Gemini did not return page-extraction data');
      }

      const pagesData = JSON.parse(text);
      db.documents[docIndex].pages = pagesData.pages;
      saveDb(db);
      res.json(pagesData.pages);
    } else {
      // Decode content if it was encoded, or use directly
      let plainText = doc.content;
      // If it looks like base64, try to decode it (just in case for docx/doc)
      if (doc.type === 'docx' && !plainText.includes(' ') && plainText.length > 100) {
        try {
          const buffer = Buffer.from(plainText, 'base64');
          plainText = buffer.toString('utf-8');
          // Filter printable text if it looks like binary
          if (plainText.includes('PK')) {
            plainText = "This is a DOCX document file. Let's study and annotate its pages. [Binary file parsed]";
          }
        } catch (e) {
          // ignore
        }
      }

      // Segment content into paginated parts
      const segmentSize = 1500;
      const pages = [];
      let charIdx = 0;
      let pageNum = 1;

      while (charIdx < plainText.length) {
        let chunk = plainText.substring(charIdx, charIdx + segmentSize);
        if (charIdx + segmentSize < plainText.length) {
          const lastSpace = chunk.lastIndexOf(' ');
          if (lastSpace > segmentSize - 200) {
            chunk = chunk.substring(0, lastSpace);
          }
        }

        pages.push({
          pageNumber: pageNum,
          title: `Section ${pageNum}`,
          content: chunk.trim()
        });

        charIdx += chunk.length;
        pageNum++;
      }

      if (pages.length === 0) {
        pages.push({
          pageNumber: 1,
          title: 'Empty Document',
          content: 'No readable content found in the document.'
        });
      }

      db.documents[docIndex].pages = pages;
      saveDb(db);
      res.json(pages);
    }
  } catch (err: any) {
    console.error('Pages parsing error:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST Semantic Search
app.post('/api/documents/semantic-search', async (req, res) => {
  try {
    const { query } = req.body;
    if (!query || !query.trim()) {
      return res.json({ results: [] });
    }

    const db = loadDb();
    if (!db.documents || db.documents.length === 0) {
      return res.json({ results: [] });
    }

    const docsToScore = db.documents.map(d => {
      let snippet = '';
      if (d.type === 'txt') {
        snippet = d.content ? d.content.substring(0, 1200) : '';
      } else if (d.pages && d.pages.length > 0) {
        snippet = d.pages.map(p => p.content).join('\n').substring(0, 1200);
      } else if (d.content && d.type !== 'pdf') {
        snippet = d.content.substring(0, 1200);
      } else {
        snippet = '[Unparsed PDF content, refer to title and type]';
      }
      return {
        id: d.id,
        title: d.title,
        type: d.type,
        snippet: snippet
      };
    });

    const client = getGeminiClient();
    const responseSchema = {
      type: Type.OBJECT,
      properties: {
        results: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              score: { type: Type.INTEGER },
              reason: { type: Type.STRING }
            },
            required: ['id', 'score', 'reason']
          }
        }
      },
      required: ['results']
    };

    const prompt = `You are an advanced semantic search engine and information retrieval assistant.
Your task is to analyze the user's search query and evaluate the semantic relevance of each document in the library.

User Query: "${query}"

Here is the list of documents with their IDs, titles, types, and brief content snippets:
${JSON.stringify(docsToScore, null, 2)}

Evaluate the conceptual relevance of each document to the user query. Assign a relevance score from 0 to 100:
- Score 80-100: High relevance (the document directly discusses or is heavily related to the query topic).
- Score 40-79: Moderate relevance (the document touches on related concepts, synonyms, or has indirect context).
- Score 20-39: Low relevance (very minor or tenuous connection).
- Score 0-19: Irrelevant.

Provide a brief, single-sentence human-readable explanation (reason) for the assigned score (e.g., "Discusses the primary equations of thermodynamics mentioned in your query" or "Mentions historical background but does not contain chemical properties").
Return the results in the requested JSON structure.`;

    const response = await client.models.generateContent({
      model: 'gemini-3.5-flash',
      contents: prompt,
      config: {
        systemInstruction: 'You are an expert semantic search and content relevance analyzer.',
        responseMimeType: 'application/json',
        responseSchema: responseSchema
      }
    });

    const text = response.text;
    if (!text) {
      throw new Error('Gemini did not return semantic search results');
    }

    const resultsData = JSON.parse(text);
    res.json(resultsData);
  } catch (err: any) {
    console.error('Semantic search error:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST Upload Document
app.post('/api/documents', (req, res) => {
  try {
    const { title, type, content, size } = req.body;
    if (!title || !type || !content) {
      return res.status(400).json({ error: 'Missing document fields (title, type, content)' });
    }

    const db = loadDb();
    const newDoc: DocumentItem = {
      id: 'doc_' + Math.random().toString(36).substring(2, 11),
      title,
      type,
      size: size || 'Unknown size',
      uploadedAt: new Date().toISOString(),
      content
    };

    db.documents.push(newDoc);
    saveDb(db);

    res.status(201).json({
      id: newDoc.id,
      title: newDoc.title,
      type: newDoc.type,
      size: newDoc.size,
      uploadedAt: newDoc.uploadedAt,
      hasSummary: false
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE Document
app.delete('/api/documents/:id', (req, res) => {
  try {
    const db = loadDb();
    const docIndex = db.documents.findIndex(d => d.id === req.params.id);
    if (docIndex === -1) {
      return res.status(404).json({ error: 'Document not found' });
    }

    // Remove document
    db.documents.splice(docIndex, 1);
    
    // Clean up associated chats and quizzes
    db.chats = db.chats.filter(c => c.documentId !== req.params.id);
    db.quizzes = db.quizzes.filter(q => q.documentId !== req.params.id);

    saveDb(db);
    res.json({ message: 'Document and associated data deleted successfully' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// POST Summarize Document
app.post('/api/documents/:id/summarize', async (req, res) => {
  try {
    const db = loadDb();
    const docIndex = db.documents.findIndex(d => d.id === req.params.id);
    if (docIndex === -1) {
      return res.status(404).json({ error: 'Document not found' });
    }

    const doc = db.documents[docIndex];

    // If summary already exists, return it directly
    if (doc.summary) {
      return res.json(doc.summary);
    }

    const client = getGeminiClient();

    let contents: any;
    if (doc.type === 'pdf') {
      contents = [
        {
          inlineData: {
            mimeType: 'application/pdf',
            data: doc.content // base64 string
          }
        },
        'Analyze this PDF document and generate a structured summary.'
      ];
    } else {
      contents = `Analyze this document titled "${doc.title}" and generate a structured summary.\n\nContent:\n${doc.content}`;
    }

    const response = await client.models.generateContent({
      model: 'gemini-3.5-flash',
      contents: contents,
      config: {
        systemInstruction: `You are an expert document analysis agent. Provide a rigorous, premium quality summary of the document.
Return your response ONLY in JSON format with exactly the following keys:
- executiveSummary: a highly polished paragraph summarizing the core intent, value, and context of the document.
- bulletPoints: an array of 4-6 concise key bullet points summarizing core information.
- keyInsights: an array of 3-4 profound takeaways or discoveries.
- actionItems: an array of 3-5 concrete action items or next steps.`,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            executiveSummary: { type: Type.STRING },
            bulletPoints: {
              type: Type.ARRAY,
              items: { type: Type.STRING }
            },
            keyInsights: {
              type: Type.ARRAY,
              items: { type: Type.STRING }
            },
            actionItems: {
              type: Type.ARRAY,
              items: { type: Type.STRING }
            }
          },
          required: ['executiveSummary', 'bulletPoints', 'keyInsights', 'actionItems']
        }
      }
    });

    const summaryText = response.text;
    if (!summaryText) {
      throw new Error('Gemini did not return any summary response');
    }

    const summaryData = JSON.parse(summaryText);
    db.documents[docIndex].summary = summaryData;
    saveDb(db);

    res.json(summaryData);
  } catch (err: any) {
    console.error('Summarize error:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET Chats for Document (or All Chats)
app.get('/api/chats', (req, res) => {
  try {
    const { documentId } = req.query;
    const db = loadDb();
    let chats = db.chats;
    if (documentId) {
      chats = chats.filter(c => c.documentId === documentId);
    }
    res.json(chats);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// POST New Chat Session
app.post('/api/chats', (req, res) => {
  try {
    const { documentId, title } = req.body;
    if (!documentId) {
      return res.status(400).json({ error: 'Missing documentId' });
    }

    const db = loadDb();
    const doc = db.documents.find(d => d.id === documentId);
    if (!doc) {
      return res.status(404).json({ error: 'Document not found' });
    }

    const newChat: ChatSession = {
      id: 'chat_' + Math.random().toString(36).substring(2, 11),
      documentId,
      title: title || `Chat regarding ${doc.title}`,
      messages: [],
      createdAt: new Date().toISOString()
    };

    db.chats.push(newChat);
    saveDb(db);

    res.status(201).json(newChat);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// POST Send Message & Get Gemini Reply
app.post('/api/chats/:id/messages', async (req, res) => {
  try {
    const { text } = req.body;
    if (!text) {
      return res.status(400).json({ error: 'Missing message text' });
    }

    const db = loadDb();
    const chatIndex = db.chats.findIndex(c => c.id === req.params.id);
    if (chatIndex === -1) {
      return res.status(404).json({ error: 'Chat session not found' });
    }

    const chat = db.chats[chatIndex];
    const doc = db.documents.find(d => d.id === chat.documentId);
    if (!doc) {
      return res.status(404).json({ error: 'Associated document not found' });
    }

    // Add user message
    const userMsg: Message = {
      id: 'msg_' + Math.random().toString(36).substring(2, 11),
      sender: 'user',
      text,
      timestamp: new Date().toISOString()
    };
    chat.messages.push(userMsg);

    const client = getGeminiClient();

    // Setup contents for chat
    const contents: any[] = [];

    // Add Document context as the initial message part
    if (doc.type === 'pdf') {
      contents.push({
        role: 'user',
        parts: [
          {
            inlineData: {
              mimeType: 'application/pdf',
              data: doc.content // base64
            }
          },
          {
            text: `You are SmartDocs AI, a premium virtual research and document analysis assistant. 
The user has uploaded this PDF document titled "${doc.title}". Keep all answers completely truthful, clear, and based directly on the provided document context. If the answers cannot be derived from the document, let the user know while using your broader intelligence to offer helpful hints.`
          }
        ]
      });
    } else {
      contents.push({
        role: 'user',
        parts: [
          {
            text: `You are SmartDocs AI, a premium virtual research and document analysis assistant.
The user has uploaded a document titled "${doc.title}" with the following content:

--- START OF DOCUMENT CONTENT ---
${doc.content}
--- END OF DOCUMENT CONTENT ---

Keep all answers completely truthful, clear, and based directly on the provided document context. If the answers cannot be derived from the document, let the user know while using your broader intelligence to offer helpful hints.`
          }
        ]
      });
    }

    // Add conversation history
    // Since we've already set context, we can append standard messages
    chat.messages.forEach(msg => {
      contents.push({
        role: msg.sender === 'user' ? 'user' : 'model',
        parts: [{ text: msg.text }]
      });
    });

    const response = await client.models.generateContent({
      model: 'gemini-3.5-flash',
      contents: contents,
      config: {
        systemInstruction: 'Answer queries with beautiful, readable, clear markdown formatting. Do not assume or hallucinate information not supported by the document, but explain your reasoning beautifully.'
      }
    });

    const replyText = response.text || "I'm sorry, I couldn't generate a response based on this document context.";

    // Add assistant message
    const assistantMsg: Message = {
      id: 'msg_' + Math.random().toString(36).substring(2, 11),
      sender: 'assistant',
      text: replyText,
      timestamp: new Date().toISOString()
    };
    chat.messages.push(assistantMsg);

    db.chats[chatIndex] = chat;
    saveDb(db);

    res.json({
      userMessage: userMsg,
      assistantMessage: assistantMsg
    });
  } catch (err: any) {
    console.error('Chat error:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET Quizzes for Document (or All)
app.get('/api/quizzes', (req, res) => {
  try {
    const { documentId } = req.query;
    const db = loadDb();
    let quizzes = db.quizzes;
    if (documentId) {
      quizzes = quizzes.filter(q => q.documentId === documentId);
    }
    res.json(quizzes);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// POST Create Quiz for Document
app.post('/api/documents/:id/quiz', async (req, res) => {
  try {
    const { difficulty } = req.body;
    if (!difficulty) {
      return res.status(400).json({ error: 'Missing difficulty level' });
    }

    const db = loadDb();
    const doc = db.documents.find(d => d.id === req.params.id);
    if (!doc) {
      return res.status(404).json({ error: 'Document not found' });
    }

    const client = getGeminiClient();

    let contents: any;
    if (doc.type === 'pdf') {
      contents = [
        {
          inlineData: {
            mimeType: 'application/pdf',
            data: doc.content // base64
          }
        },
        `Generate a ${difficulty} difficulty level multiple-choice quiz of 5 questions based on this PDF.`
      ];
    } else {
      contents = `Generate a ${difficulty} difficulty level multiple-choice quiz of 5 questions based on this document content.\n\nDocument Title: ${doc.title}\n\nContent:\n${doc.content}`;
    }

    const response = await client.models.generateContent({
      model: 'gemini-3.5-flash',
      contents: contents,
      config: {
        systemInstruction: `You are an expert educator and exam developer. Your goal is to design a multiple choice quiz of exactly 5 questions testing critical and minor aspects of the provided document at a ${difficulty} difficulty level.
For each question:
- question: a highly informative, unambiguous question testing comprehension of the document.
- options: an array of EXACTLY 4 highly plausible answers.
- correctAnswer: a 0-indexed number indicating the correct answer choice.
- explanation: a short but highly informative paragraph explaining why the answer is correct with references to the content.
Return your answer strictly in JSON format.`,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              question: { type: Type.STRING },
              options: {
                type: Type.ARRAY,
                items: { type: Type.STRING }
              },
              correctAnswer: { type: Type.INTEGER, description: 'The 0-indexed number of the correct option' },
              explanation: { type: Type.STRING, description: 'Explanation of the answer' }
            },
            required: ['question', 'options', 'correctAnswer', 'explanation']
          }
        }
      }
    });

    const quizText = response.text;
    if (!quizText) {
      throw new Error('Gemini did not return any quiz data');
    }

    const rawQuestions = JSON.parse(quizText);
    const formattedQuestions = rawQuestions.map((q: any) => ({
      id: 'q_' + Math.random().toString(36).substring(2, 11),
      question: q.question,
      options: q.options,
      correctAnswer: q.correctAnswer,
      explanation: q.explanation
    }));

    const newQuiz: Quiz = {
      id: 'quiz_' + Math.random().toString(36).substring(2, 11),
      documentId: doc.id,
      difficulty: difficulty as Difficulty,
      questions: formattedQuestions
    };

    db.quizzes.push(newQuiz);
    saveDb(db);

    res.status(201).json(newQuiz);
  } catch (err: any) {
    console.error('Quiz creation error:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST Submit Quiz Score
app.post('/api/quizzes/:id/submit', (req, res) => {
  try {
    const { score } = req.body;
    if (score === undefined) {
      return res.status(400).json({ error: 'Missing score' });
    }

    const db = loadDb();
    const quizIndex = db.quizzes.findIndex(q => q.id === req.params.id);
    if (quizIndex === -1) {
      return res.status(404).json({ error: 'Quiz not found' });
    }

    db.quizzes[quizIndex].score = score;
    db.quizzes[quizIndex].completedAt = new Date().toISOString();
    saveDb(db);

    res.json(db.quizzes[quizIndex]);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Connect Vite integration or serve production files
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
