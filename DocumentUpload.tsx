import React, { useRef, useState } from 'react';
import { Upload, File, FileText, AlertCircle, CheckCircle2, RefreshCw } from 'lucide-react';
import { motion } from 'motion/react';
import GlassCard from './GlassCard';

interface DocumentUploadProps {
  onUploadSuccess: (newDoc: any) => void;
}

export const DocumentUpload: React.FC<DocumentUploadProps> = ({ onUploadSuccess }) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const files = e.dataTransfer.files;
    if (files && files.length > 0) {
      processFile(files[0]);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      processFile(files[0]);
    }
  };

  const triggerFileSelect = () => {
    fileInputRef.current?.click();
  };

  // Process and convert file
  const processFile = async (file: File) => {
    setError(null);
    setSuccessMsg(null);
    setProgress(0);

    const validTypes = [
      'application/pdf',
      'text/plain',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document', // DOCX
      'application/msword' // DOC
    ];

    const fileType = file.type;
    const fileExtension = file.name.split('.').pop()?.toLowerCase();

    const isValid = validTypes.includes(fileType) || ['pdf', 'txt', 'docx', 'doc'].includes(fileExtension || '');
    if (!isValid) {
      setError('Unsupported file type. Please upload a PDF, DOCX, or TXT file.');
      return;
    }

    // Max 10MB
    if (file.size > 10 * 1024 * 1024) {
      setError('File is too large. Maximum supported size is 10MB.');
      return;
    }

    setIsUploading(true);

    // Simulate preparation progress
    let prepProgress = 0;
    const interval = setInterval(() => {
      prepProgress += 10;
      if (prepProgress <= 60) {
        setProgress(prepProgress);
      } else {
        clearInterval(interval);
      }
    }, 150);

    try {
      let content = '';
      let type: 'pdf' | 'docx' | 'txt' = 'txt';

      if (fileExtension === 'pdf') {
        type = 'pdf';
        // Convert to base64
        content = await fileToBase64(file);
      } else if (fileExtension === 'docx' || fileExtension === 'doc') {
        type = 'docx';
        // For DOCX, we send base64 or a text approximation
        // Let's send the file as base64 to let Gemini handle it or process it
        content = await fileToBase64(file);
      } else {
        type = 'txt';
        content = await fileToText(file);
      }

      setProgress(80);

      // Upload to server API
      const response = await fetch('/api/documents', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          title: file.name,
          type,
          content,
          size: formatBytes(file.size)
        })
      });

      if (!response.ok) {
        const errData = await response.json();
        throw new Error(errData.error || 'Failed to upload document');
      }

      const newDoc = await response.json();
      setProgress(100);
      setSuccessMsg(`"${file.name}" uploaded successfully!`);
      onUploadSuccess(newDoc);
    } catch (err: any) {
      console.error(err);
      setError(err.message || 'Error occurred while uploading file');
    } finally {
      clearInterval(interval);
      setIsUploading(false);
    }
  };

  const fileToText = (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => resolve(e.target?.result as string || '');
      reader.onerror = (e) => reject(new Error('Failed to read text file'));
      reader.readAsText(file);
    });
  };

  const fileToBase64 = (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const result = e.target?.result as string || '';
        // Extract base64 representation from DataURL (removes "data:*/*;base64," prefix)
        const base64Data = result.split(',')[1] || '';
        resolve(base64Data);
      };
      reader.onerror = (e) => reject(new Error('Failed to read file buffer'));
      reader.readAsDataURL(file);
    });
  };

  const formatBytes = (bytes: number, decimals = 1) => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const dm = decimals < 0 ? 0 : decimals;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
  };

  return (
    <GlassCard className="border border-dashed border-white/10 hover:border-brand-purple/40 transition-all p-8 text-center" id="doc-upload-card">
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`rounded-2xl py-10 px-4 flex flex-col items-center justify-center cursor-pointer transition-all ${
          isDragging ? 'bg-brand-purple/10 border-brand-purple' : 'bg-transparent'
        }`}
        onClick={triggerFileSelect}
        id="dropzone"
      >
        <input
          type="file"
          ref={fileInputRef}
          onChange={handleFileChange}
          accept=".pdf,.txt,.docx,.doc"
          className="hidden"
          id="file-input-manual"
        />

        {isUploading ? (
          <div className="space-y-4 flex flex-col items-center w-full max-w-xs">
            <div className="relative flex items-center justify-center">
              <RefreshCw className="w-12 h-12 text-brand-cyan animate-spin" />
              <span className="absolute text-xs font-bold text-white">{progress}%</span>
            </div>
            <div className="w-full bg-white/5 rounded-full h-1.5 overflow-hidden">
              <motion.div
                className="bg-gradient-to-r from-brand-cyan to-brand-purple h-full"
                initial={{ width: 0 }}
                animate={{ width: `${progress}%` }}
                transition={{ duration: 0.1 }}
              />
            </div>
            <p className="text-xs text-gray-400">Extracting structure and analyzing metadata...</p>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-brand-purple/10 to-brand-cyan/10 flex items-center justify-center mx-auto border border-brand-purple/20 shadow-lg shadow-brand-purple/5 group-hover:scale-105 transition-transform">
              <Upload className="w-8 h-8 text-brand-purple" />
            </div>
            <div>
              <p className="text-base font-semibold text-white">
                Drag & Drop files here, or <span className="text-brand-cyan hover:underline">browse</span>
              </p>
              <p className="text-xs text-gray-500 mt-1">Supports PDF, DOCX, and TXT files (up to 10MB)</p>
            </div>
          </div>
        )}
      </div>

      {/* Feedbacks */}
      {error && (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="mt-4 flex items-center justify-center space-x-2 p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs text-left"
          id="upload-error"
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </motion.div>
      )}

      {successMsg && (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="mt-4 flex items-center justify-center space-x-2 p-3 rounded-xl bg-green-500/10 border border-green-500/20 text-green-400 text-xs text-left"
          id="upload-success"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{successMsg}</span>
        </motion.div>
      )}
    </GlassCard>
  );
};
export default DocumentUpload;
