import 'package:flutter/material.dart';
import '../l10n/strings.dart';
import '../services/api_client.dart';
import 'case_detail_screen.dart';

class CasesScreen extends StatefulWidget {
  final String lang;
  final String mode; // 'upcoming' | 'completed'
  const CasesScreen({super.key, required this.lang, required this.mode});

  @override
  State<CasesScreen> createState() => _CasesScreenState();
}

class _CasesScreenState extends State<CasesScreen> {
  List<dynamic> _cases = [];
  bool _loading = true;
  String _err = '';

  bool get isAr => widget.lang == 'ar';

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() { _loading = true; _err = ''; });
    try {
      final res = await ApiClient.get('/cases');
      setState(() => _cases = (res as List?) ?? []);
    } catch (e) {
      setState(() => _err = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final filtered = _cases.where((c) {
      final s = (c['status'] ?? '').toString();
      if (widget.mode == 'completed') return s == 'COMPLETED' || s == 'FOLLOW_UP';
      return s != 'COMPLETED' && s != 'CANCELLED' && s != 'FOLLOW_UP';
    }).toList();

    final title = widget.mode == 'completed'
        ? L10n.t(widget.lang, 'completedTitle')
        : L10n.t(widget.lang, 'upcomingTitle');

    return Scaffold(
      appBar: AppBar(
        title: Text(title),
        actions: [IconButton(onPressed: _load, icon: const Icon(Icons.refresh))],
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _err.isNotEmpty
              ? Center(child: Text(_err, style: const TextStyle(color: Colors.red)))
              : filtered.isEmpty
                  ? Center(child: Text(L10n.t(widget.lang, 'noCases'), style: const TextStyle(color: Colors.grey)))
                  : RefreshIndicator(
                      onRefresh: _load,
                      child: ListView.separated(
                        padding: const EdgeInsets.all(16),
                        itemCount: filtered.length,
                        separatorBuilder: (_, _) => const SizedBox(height: 10),
                        itemBuilder: (_, idx) {
                          final c = Map<String, dynamic>.from(filtered[idx]);
                          return Card(
                            child: ListTile(
                              title: Text('${c['case_number']} · ${c['specialty'] ?? c['service_type']}', style: const TextStyle(fontWeight: FontWeight.bold)),
                              subtitle: Text('${c['reason'] ?? ''}\nStatus: ${c['status']}', maxLines: 2, overflow: TextOverflow.ellipsis),
                              isThreeLine: true,
                              trailing: const Icon(Icons.chevron_right),
                              onTap: () async {
                                await Navigator.push(context, MaterialPageRoute(builder: (_) => CaseDetailScreen(lang: widget.lang, caseId: c['id'].toString())));
                                _load();
                              },
                            ),
                          );
                        },
                      ),
                    ),
    );
  }
}
