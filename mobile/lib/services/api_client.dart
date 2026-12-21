import 'dart:convert';
import 'dart:io';
import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import 'package:open_filex/open_filex.dart';
import 'package:path_provider/path_provider.dart';

class ApiException implements Exception {
  final int statusCode;
  final String message;
  final String? messageAr;
  ApiException(this.statusCode, this.message, {this.messageAr});
  String localized(String lang) => (lang == 'ar' && messageAr != null && messageAr!.isNotEmpty) ? messageAr! : message;
  @override
  String toString() => message;
}

class ApiClient {
  static const String baseUrl = 'https://alodoc.online/api/v1';
  static const _tokenKey = 'alo_patient_jwt';
  static const _storage = FlutterSecureStorage();

  static String? _token;

  static String get platformHeader {
    if (kIsWeb) return 'web';
    if (Platform.isIOS) return 'ios';
    if (Platform.isAndroid) return 'android';
    return 'web';
  }

  static Future<void> loadToken() async {
    _token = await _storage.read(key: _tokenKey);
  }

  static Future<void> setToken(String? token) async {
    _token = token;
    if (token == null || token.isEmpty) {
      await _storage.delete(key: _tokenKey);
    } else {
      await _storage.write(key: _tokenKey, value: token);
    }
  }

  static bool get hasToken => _token != null && _token!.isNotEmpty;

  static Map<String, String> _headers({bool jsonBody = true}) => {
        if (jsonBody) 'Content-Type': 'application/json',
        'x-client-platform': platformHeader,
        if (_token != null && _token!.isNotEmpty) 'Authorization': 'Bearer $_token',
      };

  static dynamic _parse(http.Response res) {
    dynamic body;
    try {
      body = res.body.isNotEmpty ? jsonDecode(res.body) : {};
    } catch (_) {
      body = {'error': res.body};
    }
    if (res.statusCode >= 200 && res.statusCode < 300) return body;
    final msg = (body is Map ? (body['error'] ?? body['message']) : null)?.toString() ?? 'Request failed (${res.statusCode})';
    final msgAr = (body is Map ? body['message_ar'] : null)?.toString();
    throw ApiException(res.statusCode, msg, messageAr: msgAr);
  }

  static Future<dynamic> get(String path) async {
    final res = await http.get(Uri.parse('$baseUrl$path'), headers: _headers(jsonBody: false));
    return _parse(res);
  }

  static Future<dynamic> post(String path, [Map<String, dynamic>? body]) async {
    final res = await http.post(
      Uri.parse('$baseUrl$path'),
      headers: _headers(),
      body: jsonEncode(body ?? {}),
    );
    return _parse(res);
  }

  static Future<dynamic> patch(String path, [Map<String, dynamic>? body]) async {
    final res = await http.patch(
      Uri.parse('$baseUrl$path'),
      headers: _headers(),
      body: jsonEncode(body ?? {}),
    );
    return _parse(res);
  }

  static Future<dynamic> uploadFile(String path, String filePath, String fileName, {String category = 'Medical Report'}) async {
    final req = http.MultipartRequest('POST', Uri.parse('$baseUrl$path'));
    req.headers.addAll(_headers(jsonBody: false));
    req.fields['category'] = category;
    req.files.add(await http.MultipartFile.fromPath('file', filePath, filename: fileName));
    final streamed = await req.send();
    final res = await http.Response.fromStream(streamed);
    return _parse(res);
  }

  static Future<void> downloadAndOpen(String path, String fileName) async {
    final res = await http.get(Uri.parse('$baseUrl$path'), headers: _headers(jsonBody: false));
    if (res.statusCode < 200 || res.statusCode >= 300) {
      throw ApiException(res.statusCode, 'Download failed (${res.statusCode})');
    }
    final dir = await getTemporaryDirectory();
    final safeName = fileName.replaceAll(RegExp(r'[^a-zA-Z0-9._-]'), '_');
    final file = File('${dir.path}/$safeName');
    await file.writeAsBytes(res.bodyBytes, flush: true);
    final result = await OpenFilex.open(file.path);
    if (result.type != ResultType.done) {
      throw ApiException(500, result.message);
    }
  }
}
