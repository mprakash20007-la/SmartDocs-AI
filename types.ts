export type Difficulty = 'easy' | 'medium' | 'hard';

export interface Question {
  id: string;
  question: string;
  options: string[];
  correctAnswer: number; // Index of correct option (0-3)
  explanation: string;
}

export interface Quiz {
  id: string;
  documentId: string;
  difficulty: Difficulty;
  questions: Question[];
  score?: number;
  completedAt?: string;
}

export interface DocumentSummary {
  executiveSummary: string;
  bulletPoints: string[];
  keyInsights: string[];
  actionItems: string[];
}

export interface Annotation {
  id: string;
  type: 'highlight' | 'note';
  text?: string; // Highlighting text content
  color: string; // Color name or hex
  page: number; // Page number
  noteText?: string; // Text content of the sticky note
  x?: number; // X position percentage (0-100)
  y?: number; // Y position percentage (0-100)
  startIndex?: number; // Start character index of highlight
  endIndex?: number; // End character index of highlight
  createdAt: string;
}

export interface DocumentPage {
  pageNumber: number;
  title: string;
  content: string;
}

export interface DocumentItem {
  id: string;
  title: string;
  type: 'pdf' | 'docx' | 'txt';
  size: string;
  uploadedAt: string;
  content: string; // Extracted text content
  summary?: DocumentSummary;
  annotations?: Annotation[];
  pages?: DocumentPage[];
  semanticScore?: number;
  semanticReason?: string;
}

export interface Message {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  timestamp: string;
}

export interface ChatSession {
  id: string;
  documentId: string;
  title: string;
  messages: Message[];
  createdAt: string;
}

export interface UserStats {
  totalDocuments: number;
  totalChats: number;
  totalQuizzes: number;
  totalQuestionsAnswered: number;
  averageScore: number;
}

export type PageId =
  | 'landing'
  | 'auth'
  | 'dashboard'
  | 'library'
  | 'chat'
  | 'summary'
  | 'quiz'
  | 'viewer'
  | 'profile'
  | 'settings';
