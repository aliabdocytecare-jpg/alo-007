import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../services/api_client.dart';

class CaseDetailScreen extends StatefulWidget {
  final String lang;
  final String caseId;
  const CaseDetailScreen({super.key, required this.lang, required this.caseId});

  @override
  State<CaseDetailScreen> createState() => _CaseDetailScreenState();
}

class _CaseDetailScreenState extends State<CaseDetailScreen> {
  Map<String, dynamic>? _c;
  bool _loading = true;
  String _err = '';
  bool _busy = false;

  bool get isAr => widget.lang == 'ar';

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() { _loading = true; _err = ''; });
    try {
      final res = await ApiClient.get('/cases/${widget.caseId}?lang=${widget.lang}');
      setState(() => _c = Map<String, dynamic>.from(res));
    } catch (e) {
      setState(() => _err = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _uploadDoc() async {
    final files = await FilePicker.pickFiles(type: FileType.custom, allowedExtensions: ['pdf', 'jpg', 'jpeg', 'png', 'docx']);
    final f = files.firstOrNull;
    if (f?.path == null) return;
    setState(() => _busy = true);
    try {
      await ApiClient.uploadFile('/cases/${widget.caseId}/documents', f!.path!, f.name);
      await _load();
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _cancelCase() async {
    final ctrl = TextEditingController();
    final reason = await showDialog<String>(
      context: context,
      builder: (_) => AlertDialog(
        title: Text(isAr ? 'إلغاء الحالة' : 'Cancel Case'),
        content: TextField(controller: ctrl, decoration: InputDecoration(hintText: isAr ? 'سبب الإلغاء' : 'Cancellation reason')),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: Text(isAr ? 'إلغاء' : 'Back')),
          FilledButton(onPressed: () => Navigator.pop(context, ctrl.text.trim()), child: Text(isAr ? 'تأكيد' : 'Confirm')),
        ],
      ),
    );
    if (reason == null || reason.isEmpty) return;
    setState(() => _busy = true);
    try {
      await ApiClient.post('/cases/${widget.caseId}/cancel', {'reason': reason});
      await _load();
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = _c;
    return Scaffold(
      appBar: AppBar(
        title: Text(c?['case_number']?.toString() ?? (isAr ? 'تفاصيل الحالة' : 'Case Details')),
        actions: [IconButton(onPressed: _load, icon: const Icon(Icons.refresh))],
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _err.isNotEmpty
              ? Center(child: Text(_err, style: const TextStyle(color: Colors.red)))
              : c == null
                  ? const SizedBox.shrink()
                  : SingleChildScrollView(
                      padding: const EdgeInsets.all(16),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Card(
                            child: Padding(
                              padding: const EdgeInsets.all(14),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text('${c['case_number']} · ${c['status']}', style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold, color: Color(0xFF0D3B3E))),
                                  const SizedBox(height: 6),
                                  Text('${c['service_type'] ?? ''} ${c['specialty'] != null ? '· ${c['specialty']}' : ''}'),
                                  const SizedBox(height: 8),
                                  Text(c['reason']?.toString() ?? '—'),
                                ],
                              ),
                            ),
                          ),
                          if (c['consultation']?['meet_url'] != null) ...[
                            const SizedBox(height: 12),
                            FilledButton.icon(
                              onPressed: () => launchUrl(Uri.parse(c['consultation']['meet_url']), mode: LaunchMode.externalApplication),
                              icon: const Icon(Icons.video_call),
                              label: Text(isAr ? 'انضمام لاجتماع Google Meet' : 'Join Google Meet Consultation'),
                            ),
                          ],
                          if (c['final_report_published'] == true && (c['final_report_ar'] != null || c['final_report_en'] != null)) ...[
                            const SizedBox(height: 14),
                            Card(
                              color: const Color(0xFFF0FDF4),
                              child: Padding(
                                padding: const EdgeInsets.all(14),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.stretch,
                                  children: [
                                    Text(
                                      isAr ? 'التقرير الطبي النهائي' : 'Final Medical Report (Arabic)',
                                      style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 15, color: Color(0xFF166534)),
                                    ),
                                    const SizedBox(height: 8),
                                    if (c['final_report_ar'] != null)
                                      Directionality(
                                        textDirection: TextDirection.rtl,
                                        child: Text(c['final_report_ar'].toString(), style: const TextStyle(fontSize: 15, height: 1.6)),
                                      )
                                    else
                                      Text(c['final_report_en'].toString()),
                                  ],
                                ),
                              ),
                            ),
                          ],
                          const SizedBox(height: 14),
                          Row(
                            children: [
                              Expanded(
                                child: OutlinedButton.icon(
                                  onPressed: _busy ? null : _uploadDoc,
                                  icon: const Icon(Icons.upload_file),
                                  label: Text(isAr ? 'رفع مستند' : 'Upload Report'),
                                ),
                              ),
                              if (!['COMPLETED', 'CANCELLED', 'FOLLOW_UP'].contains(c['status'])) ...[
                                const SizedBox(width: 10),
                                OutlinedButton(
                                  onPressed: _busy ? null : _cancelCase,
                                  style: OutlinedButton.styleFrom(foregroundColor: Colors.red),
                                  child: Text(isAr ? 'إلغاء' : 'Cancel'),
                                ),
                              ],
                            ],
                          ),
                        ],
                      ),
                    ),
    );
  }
}
