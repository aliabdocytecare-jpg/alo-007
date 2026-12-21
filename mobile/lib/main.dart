import 'package:flutter/material.dart';
import 'screens/home_screen.dart';
import 'services/api_client.dart';

void main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await ApiClient.loadToken();
  runApp(const AloDoctorApp());
}

class AloDoctorApp extends StatefulWidget {
  const AloDoctorApp({super.key});

  @override
  State<AloDoctorApp> createState() => _AloDoctorAppState();
}

class _AloDoctorAppState extends State<AloDoctorApp> {
  String _lang = 'ar';
  Map<String, dynamic>? _profile;

  @override
  void initState() {
    super.initState();
    _refreshSession();
  }

  Future<void> _refreshSession() async {
    if (!ApiClient.hasToken) {
      if (mounted) setState(() => _profile = null);
      return;
    }
    try {
      final me = await ApiClient.get('/auth/me');
      if (me is Map && me['kind'] == 'patient') {
        if (mounted) setState(() => _profile = Map<String, dynamic>.from(me['profile'] ?? {}));
      } else {
        await ApiClient.setToken(null);
        if (mounted) setState(() => _profile = null);
      }
    } catch (_) {
      if (mounted) setState(() => _profile = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'ALO DOCTOR',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        colorScheme: ColorScheme.fromSeed(
          seedColor: const Color(0xFF037B7E),
          primary: const Color(0xFF037B7E),
          surface: const Color(0xFFF4F8FC),
        ),
        scaffoldBackgroundColor: const Color(0xFFF4F8FC),
        fontFamily: 'NotoKufiArabic',
        useMaterial3: true,
      ),
      builder: (context, child) => Directionality(
        textDirection: _lang == 'ar' ? TextDirection.rtl : TextDirection.ltr,
        child: child ?? const SizedBox.shrink(),
      ),
      home: HomeScreen(
        lang: _lang,
        profile: _profile,
        onToggleLang: () => setState(() => _lang = _lang == 'en' ? 'ar' : 'en'),
        onRefreshSession: _refreshSession,
      ),
    );
  }
}
