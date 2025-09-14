import React from 'react';
import { View, Text, StyleSheet, FlatList } from 'react-native';

const UploadList = ({ uploads }) => {
  const renderUploadItem = ({ item }) => (
    <View style={styles.item}>
      <Text style={styles.fileName}>{item.fileName}</Text>
      <Text style={styles.status}>Status: {item.status}</Text>
      <Text style={styles.progress}>Progress: {item.progress.toFixed(1)}%</Text>
    </View>
  );

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Upload History</Text>
      <FlatList
        data={uploads}
        keyExtractor={item => item.id}
        renderItem={renderUploadItem}
        showsVerticalScrollIndicator={false}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    marginTop: 20,
  },
  title: {
    fontSize: 18,
    fontWeight: '600',
    marginBottom: 15,
    color: '#333',
  },
  item: {
    backgroundColor: 'white',
    padding: 15,
    borderRadius: 8,
    marginBottom: 10,
    elevation: 1,
  },
  fileName: {
    fontSize: 16,
    fontWeight: '500',
    marginBottom: 5,
  },
  status: {
    fontSize: 14,
    color: '#666',
    marginBottom: 2,
  },
  progress: {
    fontSize: 14,
    color: '#2196F3',
  },
});

export default UploadList;
