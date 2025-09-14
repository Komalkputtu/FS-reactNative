const express = require('express');
const multer = require('multer');
const fs = require('fs-extra');
const path = require('path');
const cors = require('cors');
const { v4: uuidv4 } = require('uuid');

const app = express();
const PORT = 3000;

// Enable CORS for all origins
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

// Create directories
const uploadsDir = path.join(__dirname, 'uploads');
const chunksDir = path.join(__dirname, 'chunks');
fs.ensureDirSync(uploadsDir);
fs.ensureDirSync(chunksDir);

// In-memory storage for upload sessions
const uploadSessions = new Map();

// Configure multer for handling multipart uploads
const storage = multer.memoryStorage();
const upload = multer({
  storage: storage,
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB per chunk
  },
});

// Disk storage handler for full (non-chunked) multipart uploads.
// Use disk storage so large files are streamed to disk instead of held in memory.
const diskStorage = multer.diskStorage({
  destination: uploadsDir,
  filename: (req, file, cb) => {
    const fileId = uuidv4();
    req._generatedFileId = fileId; // expose to handler
    // sanitize original name to avoid path issues
    const safeName = file.originalname.replace(/[^\w.\-]/g, '_');
    cb(null, `${fileId}-${safeName}`);
  },
});

const fullUpload = multer({
  storage: diskStorage,
  limits: {
    // adjust max size to your needs (example: 2GB)
    fileSize: 2 * 1024 * 1024 * 1024,
  },
});

// Middleware to log all requests
app.use((req, res, next) => {
  console.log(`${new Date().toISOString()} - ${req.method} ${req.path}`);
  next();
});

// Start upload session
app.post('/start-upload', (req, res) => {
  try {
    const { fileName, fileSize, totalChunks } = req.body;

    if (!fileName || !fileSize || !totalChunks) {
      return res.status(400).json({
        error: 'Missing required fields: fileName, fileSize, totalChunks',
      });
    }

    const fileId = uuidv4();
    const chunkDir = path.join(chunksDir, fileId);
    fs.ensureDirSync(chunkDir);

    uploadSessions.set(fileId, {
      id: fileId,
      fileName,
      fileSize,
      totalChunks,
      uploadedChunks: [],
      status: 'uploading',
      createdAt: new Date(),
      chunkDir,
    });

    console.log(
      `Upload session started: ${fileId} - ${fileName} (${totalChunks} chunks)`,
    );

    res.json({
      fileId,
      message: 'Upload session started',
    });
  } catch (error) {
    console.error('Error starting upload:', error);
    res.status(500).json({ error: 'Failed to start upload session' });
  }
});

// Upload chunk - handles base64 encoded chunks
app.post('/upload-chunk', upload.single('chunk'), async (req, res) => {
  try {
    const { fileId, chunkIndex, totalChunks } = req.body;

    console.log('Upload chunk request:', {
      fileId,
      chunkIndex,
      totalChunks,
      hasFile: !!req.file,
    });

    // Validate request
    if (!fileId) {
      return res.status(400).json({ error: 'fileId is required' });
    }

    if (chunkIndex === undefined || chunkIndex === null) {
      return res.status(400).json({ error: 'chunkIndex is required' });
    }

    const session = uploadSessions.get(fileId);
    if (!session) {
      return res.status(404).json({ error: 'Upload session not found' });
    }

    // Handle chunk data
    let chunkData;

    if (req.file) {
      // If file uploaded via multipart
      chunkData = req.file.buffer;
    } else if (req.body.chunk) {
      // If chunk sent as base64 string in body
      const base64Data = req.body.chunk.replace(/^data:.*,/, '');
      chunkData = Buffer.from(base64Data, 'base64');
    } else {
      return res.status(400).json({ error: 'No chunk data provided' });
    }

    // Save chunk to disk
    const chunkPath = path.join(session.chunkDir, `chunk-${chunkIndex}`);
    await fs.writeFile(chunkPath, chunkData);

    // Track uploaded chunk
    if (!session.uploadedChunks.includes(parseInt(chunkIndex))) {
      session.uploadedChunks.push(parseInt(chunkIndex));
    }

    console.log(
      `Chunk ${chunkIndex} saved for ${fileId} (${session.uploadedChunks.length}/${totalChunks} chunks)`,
    );

    res.json({
      message: `Chunk ${chunkIndex} uploaded successfully`,
      chunkIndex: parseInt(chunkIndex),
      fileId,
      progress: (session.uploadedChunks.length / parseInt(totalChunks)) * 100,
    });
  } catch (error) {
    console.error('Error uploading chunk:', error);
    res.status(500).json({ error: 'Failed to upload chunk: ' + error.message });
  }
});

// Merge chunks
app.post('/merge-chunks', async (req, res) => {
  try {
    const { fileId } = req.body;

    if (!fileId) {
      return res.status(400).json({ error: 'fileId is required' });
    }

    const session = uploadSessions.get(fileId);
    if (!session) {
      return res.status(404).json({ error: 'Upload session not found' });
    }

    const { fileName, totalChunks, chunkDir } = session;
    const finalFilePath = path.join(uploadsDir, `${fileId}-${fileName}`);

    console.log(`Starting merge for ${fileName} (${totalChunks} chunks)`);

    // Verify all chunks are present
    const missingChunks = [];
    for (let i = 0; i < totalChunks; i++) {
      const chunkPath = path.join(chunkDir, `chunk-${i}`);
      if (!fs.existsSync(chunkPath)) {
        missingChunks.push(i);
      }
    }

    if (missingChunks.length > 0) {
      return res.status(400).json({
        error: `Missing chunks: ${missingChunks.join(', ')}`,
        uploadedChunks: session.uploadedChunks,
        missingChunks,
      });
    }

    // Create write stream for the final file
    const writeStream = fs.createWriteStream(finalFilePath);

    // Merge chunks in order
    for (let i = 0; i < totalChunks; i++) {
      const chunkPath = path.join(chunkDir, `chunk-${i}`);
      const chunkData = await fs.readFile(chunkPath);
      writeStream.write(chunkData);
    }

    // Wait for write to complete
    await new Promise((resolve, reject) => {
      writeStream.end(() => {
        writeStream.on('finish', resolve);
        writeStream.on('error', reject);
      });
    });

    // Verify final file size
    const stats = await fs.stat(finalFilePath);
    console.log(`File merged: ${fileName}, Size: ${stats.size} bytes`);

    // Update session
    session.status = 'completed';
    session.filePath = finalFilePath;
    session.completedAt = new Date();
    session.actualFileSize = stats.size;

    // Clean up chunks
    await fs.remove(chunkDir);
    console.log(`Chunks cleaned up for ${fileId}`);

    res.json({
      message: 'File uploaded successfully',
      fileName,
      fileId,
      fileSize: stats.size,
    });
  } catch (error) {
    console.error('Error merging chunks:', error);
    res.status(500).json({ error: 'Failed to merge chunks: ' + error.message });
  }
});

// Download file
app.get('/download/:fileId', async (req, res) => {
  try {
    const { fileId } = req.params;

    const session = uploadSessions.get(fileId);
    if (!session || session.status !== 'completed') {
      return res.status(404).json({ error: 'File not found or not ready' });
    }

    const { filePath, fileName, fileSize } = session;

    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'File not found on disk' });
    }

    // Set headers for file download
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Content-Length', fileSize);

    // Stream the file
    const fileStream = fs.createReadStream(filePath);
    fileStream.pipe(res);

    fileStream.on('error', error => {
      console.error('Error streaming file:', error);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Failed to download file' });
      }
    });

    console.log(`Download started for ${fileName} (${fileId})`);
  } catch (error) {
    console.error('Error in download:', error);
    res.status(500).json({ error: 'Failed to download file' });
  }
});

// Delete file
app.delete('/delete/:fileId', async (req, res) => {
  try {
    const { fileId } = req.params;

    const session = uploadSessions.get(fileId);
    if (!session) {
      return res.status(404).json({ error: 'File not found' });
    }

    // Delete physical file if it exists
    if (session.filePath && fs.existsSync(session.filePath)) {
      await fs.remove(session.filePath);
      console.log(`File deleted: ${session.filePath}`);
    }

    // Delete chunks directory if it exists
    if (session.chunkDir && fs.existsSync(session.chunkDir)) {
      await fs.remove(session.chunkDir);
      console.log(`Chunks deleted: ${session.chunkDir}`);
    }

    // Remove from memory
    uploadSessions.delete(fileId);

    res.json({
      success: true,
      message: 'File deleted successfully',
      fileName: session.fileName,
      fileId,
    });

    console.log(`File deleted: ${session.fileName} (${fileId})`);
  } catch (error) {
    console.error('Error deleting file:', error);
    res.status(500).json({ error: 'Failed to delete file' });
  }
});

// List all uploads
app.get('/uploads', (req, res) => {
  try {
    const uploads = Array.from(uploadSessions.values())
      .map(session => ({
        id: session.id,
        fileName: session.fileName,
        fileSize: session.fileSize,
        status: session.status,
        createdAt: session.createdAt,
        completedAt: session.completedAt,
        uploadedChunks: session.uploadedChunks
          ? session.uploadedChunks.length
          : 0,
        totalChunks: session.totalChunks,
      }))
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    res.json(uploads);
    console.log(`Returning ${uploads.length} uploads`);
  } catch (error) {
    console.error('Error fetching uploads:', error);
    res.status(500).json({ error: 'Failed to fetch uploads' });
  }
});

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({
    status: 'healthy',
    uploads: uploadSessions.size,
    uptime: process.uptime(),
  });
});

// Clean up incomplete uploads on startup
const cleanupIncompleteUploads = async () => {
  try {
    // Clean chunks directory
    if (fs.existsSync(chunksDir)) {
      const chunkDirs = await fs.readdir(chunksDir);
      for (const dir of chunkDirs) {
        const dirPath = path.join(chunksDir, dir);
        await fs.remove(dirPath);
        console.log(`Cleaned up chunk directory: ${dir}`);
      }
    }
    console.log('Cleanup completed');
  } catch (error) {
    console.error('Error during cleanup:', error);
  }
};

// Start server
app.listen(PORT, '0.0.0.0', async () => {
  console.log(`\n========================================`);
  console.log(`Large File Transfer Server`);
  console.log(`========================================`);
  console.log(`Server running on http://0.0.0.0:${PORT}`);
  console.log(`Uploads directory: ${uploadsDir}`);
  console.log(`Chunks directory: ${chunksDir}`);
  console.log(`========================================\n`);

  // Clean up any incomplete uploads from previous runs
  await cleanupIncompleteUploads();
});

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('\nShutting down server...');
  process.exit(0);
});

module.exports = app;

// Accept full multipart uploads at /upload and /uploads
app.post(
  ['/upload', '/uploads'],
  fullUpload.single('file'),
  async (req, res) => {
    try {
      if (!req.file) {
        return res
          .status(400)
          .json({ error: 'No file received (field name must be "file")' });
      }

      const fileId = req._generatedFileId || uuidv4();
      const fileName = req.file.originalname;
      const filePath = req.file.path;
      const fileSize = req.file.size;

      // Create completed session record
      uploadSessions.set(fileId, {
        id: fileId,
        fileName,
        fileSize,
        totalChunks: 1,
        uploadedChunks: [0],
        status: 'completed',
        createdAt: new Date(),
        completedAt: new Date(),
        filePath,
        actualFileSize: fileSize,
      });

      console.log(
        `Full upload saved: ${fileName} (${fileSize}) -> ${filePath}`,
      );

      return res.status(201).json({
        message: 'File uploaded successfully',
        fileId,
        fileName,
        fileSize,
      });
    } catch (error) {
      console.error('Error handling full upload:', error);
      return res.status(500).json({ error: 'Failed to process upload' });
    }
  },
);
