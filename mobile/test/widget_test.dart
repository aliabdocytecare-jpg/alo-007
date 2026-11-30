import 'package:flutter_test/flutter_test.dart';
import 'package:alodoc_patient/main.dart';

void main() {
  testWidgets('AloDoctorApp builds smoke test', (WidgetTester tester) async {
    await tester.pumpWidget(const AloDoctorApp());
    expect(find.text('ALO DOCTOR'), findsOneWidget);
  });
}
