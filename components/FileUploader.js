import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import * as Progress from 'react-native-progress';

const FileUploader = ({ upload, onProgressUpdate }) => {
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadSpeed, setUploadSpeed] = useState(0);
  const [eta, setETA] = useState(0);

  useEffect(() => {
    if (upload.status === 'uploading') {
      startChunkedUpload();
    }
  }, [upload]);

  const startChunkedUpload = async () => {
    const CHUNK_SIZE = 5 * 1024 * 1024; // 5MB chunks
    const totalChunks = Math.ceil(upload.fileSize / CHUNK_SIZE);

    try {
      // Start upload session
      const sessionResponse = await fetch(
        'http://localhost:3000/start-upload',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fileName: upload.fileName,
            fileSize: upload.fileSize,
            totalChunks,
          }),
        },
      );

      const sessionData = await sessionResponse.json();
      const { fileId } = sessionData;

      // Read file as chunks and upload
      await uploadChunks(upload.filePath, fileId, totalChunks, CHUNK_SIZE);
    } catch (error) {
      console.error('Upload failed:', error);
      onProgressUpdate(upload.id, uploadProgress, 'failed');
    }
  };

  const uploadChunks = async (filePath, fileId, totalChunks, chunkSize) => {
    const startTime = Date.now();
    let uploadedBytes = 0;

    for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
      try {
        const start = chunkIndex * chunkSize;
        const end = Math.min(start + chunkSize, upload.fileSize);

        // Create FormData for chunk upload
        const formData = new FormData();

        // Read chunk from file (this is a simplified example)
        // In real implementation, you'd need to read the actual file chunk
        formData.append('chunk', {
          uri: filePath,
          type: 'application/octet-stream',
          name: `chunk-${chunkIndex}`,
          // Note: You'll need to implement proper chunk reading
          // This might require native modules for large files
        });

        formData.append('fileId', fileId);
        formData.append('chunkIndex', chunkIndex.toString());
        formData.append('totalChunks', totalChunks.toString());

        const response = await fetch('http://localhost:3000/upload-chunk', {
          method: 'POST',
          body: formData,
          headers: {
            'Content-Type': 'multipart/form-data',
          },
        });

        if (!response.ok) {
          throw new Error(`Failed to upload chunk ${chunkIndex}`);
        }

        // Update progress
        const progress = ((chunkIndex + 1) / totalChunks) * 100;
        setUploadProgress(progress);
        onProgressUpdate(upload.id, progress);

        // Calculate upload speed and ETA
        uploadedBytes += end - start;
        const elapsedTime = (Date.now() - startTime) / 1000;
        const speed = uploadedBytes / elapsedTime; // bytes per second
        const remainingBytes = upload.fileSize - uploadedBytes;
        const estimatedTimeRemaining = remainingBytes / speed;

        setUploadSpeed(speed);
        setETA(estimatedTimeRemaining);
      } catch (error) {
        console.error(`Error uploading chunk ${chunkIndex}:`, error);
        throw error;
      }
    }

    // Merge chunks
    await mergeChunks(fileId);
  };

  const mergeChunks = async fileId => {
    try {
      const response = await fetch('http://localhost:3000/merge-chunks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileId }),
      });

      if (response.ok) {
        onProgressUpdate(upload.id, 100, 'completed');
      } else {
        throw new Error('Failed to merge chunks');
      }
    } catch (error) {
      console.error('Error merging chunks:', error);
      onProgressUpdate(upload.id, uploadProgress, 'failed');
    }
  };

  const formatFileSize = bytes => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  const formatSpeed = bytesPerSecond => {
    return formatFileSize(bytesPerSecond) + '/s';
  };

  const formatTime = seconds => {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}m ${secs}s`;
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.fileName} numberOfLines={1}>
          {upload.fileName}
        </Text>
        <Text style={styles.fileSize}>{formatFileSize(upload.fileSize)}</Text>
      </View>

      <Progress.Bar
        progress={uploadProgress / 100}
        width={null}
        height={8}
        color="#4CAF50"
        unfilledColor="#e0e0e0"
        borderWidth={0}
        style={styles.progressBar}
      />

      <View style={styles.stats}>
        <Text style={styles.progressText}>{uploadProgress.toFixed(1)}%</Text>
        {upload.status === 'uploading' && uploadSpeed > 0 && (
          <>
            <Text style={styles.speedText}>{formatSpeed(uploadSpeed)}</Text>
            <Text style={styles.etaText}>ETA: {formatTime(eta)}</Text>
          </>
        )}
        <Text
          style={[
            styles.statusText,
            {
              color:
                upload.status === 'completed'
                  ? '#4CAF50'
                  : upload.status === 'failed'
                  ? '#f44336'
                  : '#2196F3',
            },
          ]}
        >
          {upload.status.toUpperCase()}
        </Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    backgroundColor: 'white',
    borderRadius: 10,
    padding: 15,
    marginBottom: 15,
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  fileName: {
    fontSize: 16,
    fontWeight: '600',
    flex: 1,
    marginRight: 10,
  },
  fileSize: {
    fontSize: 14,
    color: '#666',
  },
  progressBar: {
    marginVertical: 10,
  },
  stats: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  progressText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#4CAF50',
  },
  speedText: {
    fontSize: 12,
    color: '#666',
  },
  etaText: {
    fontSize: 12,
    color: '#666',
  },
  statusText: {
    fontSize: 12,
    fontWeight: '600',
  },
});

export default FileUploader;
