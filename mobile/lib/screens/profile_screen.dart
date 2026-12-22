import 'package:flutter/material.dart';
import '../l10n/strings.dart';
import '../services/api_client.dart';

class ProfileScreen extends StatelessWidget {
  final String lang;
  final Map<String, dynamic> profile;
  final VoidCallback onToggleLang;
  final Future<void> Function() onLogout;

  const ProfileScreen({
    super.key,
    required this.lang,
    required this.profile,
    required this.onToggleLang,
    required this.onLogout,
  });

  @override
  Widget build(BuildContext context) {
    final isAr = lang == 'ar';
    return Scaffold(
      appBar: AppBar(title: Text(L10n.t(lang, 'profile'))),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Card(
            child: Column(
              children: [
                ListTile(title: Text(isAr ? 'الاسم الكامل' : 'Full Name'), subtitle: Text((profile['full_name'] ?? '—').toString())),
                const Divider(height: 1),
                ListTile(
                  title: Text(isAr ? 'رقم الجوال' : 'Mobile Number'),
                  subtitle: Text((profile['phone'] ?? '—').toString(), textDirection: TextDirection.ltr),
                ),
                const Divider(height: 1),
                ListTile(
                  title: Text(isAr ? 'البريد الإلكتروني' : 'Email'),
                  subtitle: Text((profile['email'] ?? '—').toString(), textDirection: TextDirection.ltr),
                ),
                const Divider(height: 1),
                ListTile(
                  title: Text(isAr ? 'تاريخ الميلاد' : 'Date of Birth'),
                  subtitle: Text((profile['dob'] ?? '—').toString(), textDirection: TextDirection.ltr),
                ),
                const Divider(height: 1),
                ListTile(title: Text(isAr ? 'الجنس' : 'Gender'), subtitle: Text((profile['gender'] ?? '—').toString())),
                const Divider(height: 1),
                ListTile(title: Text(isAr ? 'الجنسية' : 'Nationality'), subtitle: Text((profile['nationality'] ?? '—').toString())),
              ],
            ),
          ),
          const SizedBox(height: 14),
          OutlinedButton.icon(
            onPressed: onToggleLang,
            icon: const Icon(Icons.language),
            label: Text(isAr ? 'Switch to English' : 'التبديل إلى العربية'),
          ),
          const SizedBox(height: 10),
          FilledButton.icon(
            style: FilledButton.styleFrom(backgroundColor: Colors.red.shade700),
            onPressed: () async {
              try {
                await ApiClient.post('/auth/logout');
              } catch (_) {}
              await ApiClient.setToken(null);
              await onLogout();
              if (context.mounted) Navigator.pop(context);
            },
            icon: const Icon(Icons.logout),
            label: Text(L10n.t(lang, 'signOut')),
          ),
        ],
      ),
    );
  }
}
