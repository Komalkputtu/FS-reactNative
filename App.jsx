import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Alert,
  ScrollView,
  ActivityIndicator,
  Platform,
} from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import * as Progress from 'react-native-progress';
import * as FileSystem from 'expo-file-system/legacy';

const App = () => {
  const [uploads, setUploads] = useState([]);
  const [isUploading, setIsUploading] = useState(false);
  const [downloadingFiles, setDownloadingFiles] = useState(new Set());

  // Use your local IP address here instead of localhost
  // For Android emulator, 10.0.2.2 points to host machine
  const BASE_URL = 'http://10.0.2.2:3000';

  useEffect(() => {
    fetchUploads();
  }, []);

  const fetchUploads = async () => {
    try {
      console.log('Fetching uploads from server...');
      const response = await fetch(`${BASE_URL}/uploads`);

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      const serverUploads = await response.json();
      console.log('Server uploads received:', serverUploads.length, 'files');

      const formattedUploads = serverUploads.map(upload => ({
        id: upload.id,
        fileName: upload.fileName,
        fileSize: upload.fileSize,
        progress: upload.status === 'completed' ? 100 : 0,
        status: upload.status,
        startTime: new Date(upload.createdAt),
        serverUpload: true,
        serverFileId: upload.id,
      }));

      setUploads(formattedUploads);
    } catch (error) {
      console.error('Error fetching uploads:', error);
      Alert.alert(
        'Connection Error',
        `Cannot sync with server: ${error.message}`,
      );
    }
  };

  const pickDocument = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: '*/*',
        copyToCacheDirectory: true,
        multiple: false,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        const file = result.assets[0];
        console.log('File selected:', file.name, 'Size:', file.size);

        if (file.size > 200 * 1024 * 1024) {
          Alert.alert(
            'Large File Detected',
            `Selected file is ${(file.size / (1024 * 1024)).toFixed(
              1,
            )}MB. This will be uploaded in chunks.`,
            [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Continue', onPress: () => startUpload(file) },
            ],
          );
        } else {
          startUpload(file);
        }
      }
    } catch (err) {
      console.error('Document picker error:', err);
      Alert.alert('Error', `Failed to pick document: ${err.message}`);
    }
  };

  const startUpload = async file => {
    const uploadId = Date.now().toString();
    const newUpload = {
      id: uploadId,
      fileName: file.name,
      fileSize: file.size,
      filePath: file.uri,
      progress: 0,
      status: 'uploading',
      startTime: new Date(),
    };

    setUploads(prev => [newUpload, ...prev]);
    setIsUploading(true);

    // Perform chunked upload using expo-file-system
    await performChunkedUpload(file, uploadId);
  };

  const performChunkedUpload = async (file, uploadId) => {
    try {
      updateUploadProgress(uploadId, 0, 'uploading');

      const MAX_RETRIES = 3;
      let attempt = 0;
      let lastError = null;

      const uploadType =
        FileSystem &&
        FileSystem.FileSystemUploadType &&
        FileSystem.FileSystemUploadType.MULTIPART
          ? FileSystem.FileSystemUploadType.MULTIPART
          : 'multipart';

      // NOTE: changed endpoint to /uploads (server uses /uploads for GET list)
      const uploadUrl = `${BASE_URL}/uploads`;

      while (attempt < MAX_RETRIES) {
        attempt++;
        try {
          const res = await FileSystem.uploadAsync(uploadUrl, file.uri, {
            httpMethod: 'POST',
            uploadType,
            fieldName: 'file',
            parameters: {
              fileName: file.name || '',
              fileSize: String(file.size || 0),
            },
            headers: {
              // add auth headers if required
            },
          });

          console.log('uploadAsync response', res);

          if (res.status >= 200 && res.status < 300) {
            updateUploadProgress(uploadId, 100, 'completed');
            await fetchUploads();
            return;
          } else {
            lastError = new Error(
              `Upload failed with status ${res.status}: ${res.body || ''}`,
            );
            console.error('uploadAsync non-2xx', res);
          }
        } catch (err) {
          lastError = err;
          console.error(`upload attempt ${attempt} failed`, err);
        }

        await new Promise(r => setTimeout(r, 1000 * attempt));
      }

      throw lastError || new Error('Upload failed after retries');
    } catch (error) {
      console.error('Upload error:', error);
      updateUploadProgress(uploadId, 0, 'failed');
      Alert.alert('Upload error', error.message || String(error));
    } finally {
      setIsUploading(false);
    }
  };

  const downloadFile = async upload => {
    const fileId = upload.serverFileId || upload.id;
    setDownloadingFiles(prev => new Set([...prev, upload.id]));

    try {
      const downloadUrl = `${BASE_URL}/download/${fileId}`;
      const fileUri = FileSystem.documentDirectory + upload.fileName;

      console.log('Starting download from:', downloadUrl);

      // Create download resumable
      const downloadResumable = FileSystem.createDownloadResumable(
        downloadUrl,
        fileUri,
        {},
        downloadProgress => {
          const progress =
            downloadProgress.totalBytesWritten /
            downloadProgress.totalBytesExpectedToWrite;
          console.log('Download progress in progress');
        },
      );

      const result = await downloadResumable.downloadAsync();

      if (result && result.uri) {
        Alert.alert(
          'Download Complete',
          `${upload.fileName} has been downloaded successfully.`,
          [
            {
              text: 'OK',
              onPress: () => console.log('Download acknowledged'),
            },
          ],
        );
        console.log('File downloaded to:', result.uri);
      }
    } catch (error) {
      console.error('Download error:', error);
      Alert.alert(
        'Download Failed',
        `Could not download ${upload.fileName}: ${error.message}`,
      );
    } finally {
      setDownloadingFiles(prev => {
        const newSet = new Set(prev);
        newSet.delete(upload.id);
        return newSet;
      });
    }
  };

  const deleteFile = async upload => {
    Alert.alert(
      'Delete File',
      `Are you sure you want to delete "${upload.fileName}"?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              const fileId = upload.serverFileId || upload.id;
              const response = await fetch(`${BASE_URL}/delete/${fileId}`, {
                method: 'DELETE',
                headers: {
                  Accept: 'application/json',
                  'Content-Type': 'application/json',
                },
              });

              if (response.ok) {
                setUploads(prev => prev.filter(u => u.id !== upload.id));
                await fetchUploads();
                Alert.alert(
                  'Success',
                  `${upload.fileName} deleted successfully`,
                );
              } else {
                throw new Error(`Server responded with ${response.status}`);
              }
            } catch (error) {
              console.error('Delete error:', error);
              Alert.alert('Error', `Failed to delete file: ${error.message}`);
            }
          },
        },
      ],
    );
  };

  const updateUploadProgress = (uploadId, progress, status = 'uploading') => {
    setUploads(prev =>
      prev.map(upload =>
        upload.id === uploadId ? { ...upload, progress, status } : upload,
      ),
    );
  };

  const retryUpload = upload => {
    Alert.alert(
      'Retry Upload',
      `Do you want to retry uploading "${upload.fileName}"?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Retry',
          onPress: () => {
            const file = {
              uri: upload.filePath,
              name: upload.fileName,
              size: upload.fileSize,
            };
            startUpload(file);
          },
        },
      ],
    );
  };

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <Text style={styles.title}>Large File Transfer</Text>
          <Text style={styles.subtitle}>Upload, Download & Delete Files</Text>
        </View>

        <ScrollView style={styles.content}>
          <TouchableOpacity
            style={[
              styles.uploadButton,
              isUploading && styles.uploadButtonDisabled,
            ]}
            onPress={pickDocument}
            disabled={isUploading}
          >
            <Text style={styles.uploadButtonText}>
              {isUploading ? 'Upload in Progress...' : 'Select File to Upload'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.refreshButton} onPress={fetchUploads}>
            <Text style={styles.refreshButtonText}>Refresh File List</Text>
          </TouchableOpacity>

          {uploads.map(upload => (
            <View key={upload.id} style={styles.uploadItem}>
              <View style={styles.fileInfo}>
                <Text style={styles.fileName} numberOfLines={1}>
                  {upload.fileName}
                </Text>
                <Text style={styles.fileSize}>
                  {(upload.fileSize / (1024 * 1024)).toFixed(1)} MB
                </Text>
              </View>

              {upload.status === 'uploading' && (
                <>
                  <Progress.Bar
                    progress={upload.progress / 100}
                    width={null}
                    height={8}
                    color="#4CAF50"
                    style={styles.progressBar}
                  />
                  <Text style={styles.progressText}>
                    {upload.progress.toFixed(1)}% Uploaded
                  </Text>
                </>
              )}

              {upload.status === 'failed' && (
                <View style={styles.failedContainer}>
                  <Text style={styles.failedText}>Upload Failed</Text>
                  <TouchableOpacity
                    style={styles.retryButton}
                    onPress={() => retryUpload(upload)}
                  >
                    <Text style={styles.retryButtonText}>Retry</Text>
                  </TouchableOpacity>
                </View>
              )}

              {upload.status === 'completed' && (
                <View style={styles.actionButtons}>
                  <TouchableOpacity
                    style={[styles.actionButton, styles.downloadButton]}
                    onPress={() => downloadFile(upload)}
                    disabled={downloadingFiles.has(upload.id)}
                  >
                    {downloadingFiles.has(upload.id) ? (
                      <ActivityIndicator size="small" color="white" />
                    ) : (
                      <Text style={styles.actionButtonText}>Download</Text>
                    )}
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.actionButton, styles.deleteButton]}
                    onPress={() => deleteFile(upload)}
                  >
                    <Text style={styles.actionButtonText}>Delete</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          ))}

          {uploads.length === 0 && (
            <View style={styles.emptyState}>
              <Text style={styles.emptyStateText}>No files uploaded yet</Text>
            </View>
          )}
        </ScrollView>
      </SafeAreaView>
    </SafeAreaProvider>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f5f5f5',
  },
  header: {
    padding: 20,
    backgroundColor: '#2196F3',
    alignItems: 'center',
    elevation: 4,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
  },
  title: {
    fontSize: 24,
    fontWeight: 'bold',
    color: 'white',
  },
  subtitle: {
    fontSize: 16,
    color: 'rgba(255,255,255,0.9)',
    marginTop: 5,
  },
  content: {
    flex: 1,
    padding: 20,
  },
  uploadButton: {
    backgroundColor: '#4CAF50',
    padding: 15,
    borderRadius: 10,
    alignItems: 'center',
    marginBottom: 10,
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 3,
  },
  uploadButtonDisabled: {
    backgroundColor: '#cccccc',
  },
  uploadButtonText: {
    color: 'white',
    fontSize: 16,
    fontWeight: '600',
  },
  refreshButton: {
    backgroundColor: '#2196F3',
    padding: 12,
    borderRadius: 8,
    alignItems: 'center',
    marginBottom: 20,
  },
  refreshButtonText: {
    color: 'white',
    fontSize: 14,
    fontWeight: '600',
  },
  uploadItem: {
    backgroundColor: 'white',
    padding: 15,
    borderRadius: 10,
    marginBottom: 15,
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
  },
  fileInfo: {
    marginBottom: 10,
  },
  fileName: {
    fontSize: 16,
    fontWeight: '600',
    marginBottom: 5,
    color: '#333',
  },
  fileSize: {
    fontSize: 14,
    color: '#666',
  },
  progressBar: {
    marginVertical: 10,
    width: '100%',
  },
  progressText: {
    fontSize: 12,
    textAlign: 'center',
    color: '#4CAF50',
    fontWeight: '500',
  },
  actionButtons: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    marginTop: 10,
  },
  actionButton: {
    flex: 1,
    padding: 12,
    borderRadius: 8,
    alignItems: 'center',
    marginHorizontal: 5,
  },
  downloadButton: {
    backgroundColor: '#2196F3',
  },
  deleteButton: {
    backgroundColor: '#f44336',
  },
  actionButtonText: {
    color: 'white',
    fontSize: 14,
    fontWeight: '600',
  },
  failedContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 10,
  },
  failedText: {
    color: '#f44336',
    fontSize: 14,
    fontWeight: '500',
  },
  retryButton: {
    backgroundColor: '#FF9800',
    paddingHorizontal: 20,
    paddingVertical: 8,
    borderRadius: 6,
  },
  retryButtonText: {
    color: 'white',
    fontSize: 12,
    fontWeight: '600',
  },
  emptyState: {
    alignItems: 'center',
    marginTop: 50,
  },
  emptyStateText: {
    fontSize: 16,
    color: '#999',
  },
});

export default App;
