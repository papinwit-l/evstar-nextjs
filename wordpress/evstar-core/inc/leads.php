<?php
/**
 * Quote form — settings and reference numbers. Leads themselves are stored
 * in Google Sheets by the Next.js site, not in WordPress.
 *
 *   Next.js server action
 *     POST /wp-json/evstar/v1/quote-ticket
 *     x-evstar-lead-secret: {EVSTAR_LEAD_SECRET}
 *     { ip }
 *   ← { reference: "EVS-261209-001", sheetId, sheetUrl, notifyTo: [...] }
 *
 * - Reference numbers restart at 001 every day (Asia/Bangkok). The counter is
 *   one row per day in wp_options, incremented atomically in MySQL, so two
 *   leads never get the same number. Counters older than 30 days are deleted
 *   by a daily job.
 * - Settings → ฟอร์มขอใบเสนอราคา (administrators only): Google Sheet URL,
 *   notification emails, counter table and clear buttons. These settings
 *   decide where customer data goes, so they are not editable by Editors and
 *   are not exposed in GraphQL.
 *
 * wp-config.php:
 *   define( 'EVSTAR_LEAD_SECRET', '<long random string>' );          // required, = LEAD_SECRET in Next.js
 *   define( 'EVSTAR_GOOGLE_SA_EMAIL', 'xxx@yyy.iam.gserviceaccount.com' ); // shown as "share the sheet with"
 */

defined( 'ABSPATH' ) || exit;

const EVSTAR_QUOTE_TZ          = 'Asia/Bangkok';
const EVSTAR_QUOTE_SEQ_PREFIX  = 'evstar_qseq_';
const EVSTAR_QUOTE_KEEP_DAYS   = 30;
const EVSTAR_QUOTE_RATE_MAX    = 5; // requests per visitor per 10 minutes
const EVSTAR_QUOTE_PAGE        = 'evstar-quote-form';

/* --- Helpers ------------------------------------------------------------ */

function evstar_quote_now(): DateTimeImmutable {
	return new DateTimeImmutable( 'now', new DateTimeZone( EVSTAR_QUOTE_TZ ) );
}

/** "https://docs.google.com/spreadsheets/d/<id>/edit#gid=0" (or a bare id) → id */
function evstar_quote_sheet_id( string $url ): string {
	$url = trim( $url );
	if ( preg_match( '#/spreadsheets/d/([a-zA-Z0-9_-]{20,})#', $url, $m ) ) {
		return $m[1];
	}
	return preg_match( '/^[a-zA-Z0-9_-]{20,}$/', $url ) ? $url : '';
}

/** @return string[] valid addresses from a comma/newline separated list */
function evstar_quote_parse_emails( string $raw ): array {
	$emails = [];
	foreach ( preg_split( '/[\s,;]+/', $raw ) as $part ) {
		$email = sanitize_email( $part );
		if ( $email && is_email( $email ) ) {
			$emails[] = $email;
		}
	}
	return array_values( array_unique( $emails ) );
}

function evstar_quote_settings(): array {
	$sheet_id = (string) get_option( 'evstar_quote_sheet_id', '' );
	return [
		'sheetId'  => $sheet_id,
		'sheetUrl' => $sheet_id ? 'https://docs.google.com/spreadsheets/d/' . $sheet_id . '/edit' : '',
		'notifyTo' => (array) get_option( 'evstar_quote_notify_emails', [] ),
	];
}

/* --- Daily counter ------------------------------------------------------ */

/** Next reference for today, e.g. EVS-261209-001. Atomic. */
function evstar_quote_next_reference(): string {
	global $wpdb;

	$now    = evstar_quote_now();
	$option = EVSTAR_QUOTE_SEQ_PREFIX . $now->format( 'Ymd' );
	add_option( $option, '0', '', false ); // no-op when today's row exists

	$wpdb->query( $wpdb->prepare(
		"UPDATE {$wpdb->options} SET option_value = LAST_INSERT_ID(option_value + 1) WHERE option_name = %s",
		$option
	) );
	$number = (int) $wpdb->get_var( 'SELECT LAST_INSERT_ID()' );
	wp_cache_delete( $option, 'options' );

	return sprintf( 'EVS-%s-%03d', $now->format( 'ymd' ), $number );
}

/** @return array<string,int> Ymd => count, newest first */
function evstar_quote_counters(): array {
	global $wpdb;
	$rows = $wpdb->get_results( $wpdb->prepare(
		"SELECT option_name, option_value FROM {$wpdb->options} WHERE option_name LIKE %s",
		$wpdb->esc_like( EVSTAR_QUOTE_SEQ_PREFIX ) . '%'
	) );
	$counters = [];
	foreach ( $rows as $row ) {
		$date = substr( $row->option_name, strlen( EVSTAR_QUOTE_SEQ_PREFIX ) );
		if ( preg_match( '/^\d{8}$/', $date ) ) {
			$counters[ $date ] = (int) $row->option_value;
		}
	}
	krsort( $counters );
	return $counters;
}

/** Delete counters for the given Ymd dates. */
function evstar_quote_delete_counters( array $dates ): int {
	$deleted = 0;
	foreach ( $dates as $date ) {
		if ( preg_match( '/^\d{8}$/', (string) $date ) && delete_option( EVSTAR_QUOTE_SEQ_PREFIX . $date ) ) {
			$deleted++;
		}
	}
	return $deleted;
}

function evstar_quote_log( string $action ): void {
	$log   = (array) get_option( 'evstar_quote_log', [] );
	$user  = wp_get_current_user();
	array_unshift( $log, [
		'time'   => evstar_quote_now()->format( 'Y-m-d H:i' ),
		'user'   => $user->exists() ? $user->display_name : 'ระบบ',
		'action' => $action,
	] );
	update_option( 'evstar_quote_log', array_slice( $log, 0, 20 ), false );
}

/* Daily clean-up of counters older than EVSTAR_QUOTE_KEEP_DAYS. */

add_action( 'init', function () {
	if ( ! wp_next_scheduled( 'evstar_quote_cleanup' ) ) {
		wp_schedule_event( time() + HOUR_IN_SECONDS, 'daily', 'evstar_quote_cleanup' );
	}
} );

add_action( 'evstar_quote_cleanup', function () {
	$cutoff = evstar_quote_now()->modify( '-' . EVSTAR_QUOTE_KEEP_DAYS . ' days' )->format( 'Ymd' );
	$old    = array_filter( array_keys( evstar_quote_counters() ), fn( $date ) => $date < $cutoff );
	evstar_quote_delete_counters( $old );
} );

/* --- REST endpoint (Next.js only) --------------------------------------- */

add_action( 'rest_api_init', function () {
	register_rest_route( 'evstar/v1', '/quote-ticket', [
		'methods'             => 'POST',
		'callback'            => 'evstar_quote_rest_ticket',
		'permission_callback' => 'evstar_quote_rest_permission',
	] );
} );

function evstar_quote_rest_permission( WP_REST_Request $request ) {
	if ( ! defined( 'EVSTAR_LEAD_SECRET' ) || strlen( (string) EVSTAR_LEAD_SECRET ) < 16 ) {
		return new WP_Error( 'evstar_not_configured', 'Lead endpoint is not configured', [ 'status' => 503 ] );
	}
	$given = (string) $request->get_header( 'x-evstar-lead-secret' );
	if ( ! hash_equals( (string) EVSTAR_LEAD_SECRET, $given ) ) {
		return new WP_Error( 'evstar_forbidden', 'Forbidden', [ 'status' => 401 ] );
	}
	return true;
}

function evstar_quote_rest_ticket( WP_REST_Request $request ) {
	$params = (array) $request->get_json_params();

	// Requests all come from Vercel, so Next.js passes the visitor's IP; only a
	// salted hash is kept, in a 10-minute transient.
	$ip = (string) ( $params['ip'] ?? '' );
	if ( '' !== $ip ) {
		$key   = 'evstar_quote_rl_' . md5( $ip . wp_salt( 'nonce' ) );
		$count = (int) get_transient( $key );
		if ( $count >= EVSTAR_QUOTE_RATE_MAX ) {
			return new WP_Error( 'evstar_rate_limited', 'Too many requests', [ 'status' => 429 ] );
		}
		set_transient( $key, $count + 1, 10 * MINUTE_IN_SECONDS );
	}

	return new WP_REST_Response( array_merge(
		[ 'reference' => evstar_quote_next_reference() ],
		evstar_quote_settings()
	), 200 );
}

/* --- Admin page: ตั้งค่าเว็บไซต์ → ฟอร์มขอใบเสนอราคา (administrators) ------ */

add_action( 'admin_menu', function () {
	global $admin_page_hooks;
	// Under the ACF "ตั้งค่าเว็บไซต์" page when it exists, else under Settings.
	$parent = isset( $admin_page_hooks['evstar-settings'] ) ? 'evstar-settings' : 'options-general.php';
	add_submenu_page( $parent, 'ฟอร์มขอใบเสนอราคา', 'ฟอร์มขอใบเสนอราคา', 'manage_options', EVSTAR_QUOTE_PAGE, 'evstar_quote_admin_page' );
}, 99 );

function evstar_quote_admin_url( array $args = [] ): string {
	global $admin_page_hooks;
	$base = isset( $admin_page_hooks['evstar-settings'] ) ? 'admin.php' : 'options-general.php';
	return add_query_arg( array_merge( [ 'page' => EVSTAR_QUOTE_PAGE ], $args ), admin_url( $base ) );
}

add_action( 'admin_post_evstar_quote', function () {
	if ( ! current_user_can( 'manage_options' ) ) {
		wp_die( 'ไม่มีสิทธิ์', 403 );
	}
	check_admin_referer( 'evstar_quote' );

	$do     = sanitize_key( $_POST['do'] ?? '' );
	$notice = '';
	$today  = evstar_quote_now()->format( 'Ymd' );

	switch ( $do ) {
		case 'save':
			$url      = esc_url_raw( wp_unslash( $_POST['sheet_url'] ?? '' ) );
			$sheet_id = evstar_quote_sheet_id( $url );
			$emails   = evstar_quote_parse_emails( wp_unslash( $_POST['notify_emails'] ?? '' ) );

			if ( '' !== trim( $url ) && '' === $sheet_id ) {
				$notice = 'error:ลิงก์ Google Sheet ไม่ถูกต้อง — คัดลอกจากแถบที่อยู่ของเบราว์เซอร์ขณะเปิดชีต';
				break;
			}
			$old_id = (string) get_option( 'evstar_quote_sheet_id', '' );
			$old_to = (array) get_option( 'evstar_quote_notify_emails', [] );
			update_option( 'evstar_quote_sheet_id', $sheet_id, false );
			update_option( 'evstar_quote_notify_emails', $emails, false );

			if ( $old_id !== $sheet_id ) {
				evstar_quote_log( $sheet_id ? 'เปลี่ยน Google Sheet เป็น ' . $sheet_id : 'ลบ Google Sheet' );
			}
			if ( $old_to !== $emails ) {
				evstar_quote_log( 'เปลี่ยนอีเมลแจ้งเตือนเป็น ' . ( $emails ? implode( ', ', $emails ) : '(ว่าง)' ) );
			}
			$notice = 'success:บันทึกแล้ว';
			break;

		case 'clear_day':
			$date = preg_replace( '/\D/', '', (string) ( $_POST['date'] ?? '' ) );
			if ( $date === $today ) {
				$notice = 'error:ตัวนับของวันนี้ล้างได้จากปุ่ม "รีเซ็ตตัวนับวันนี้" เท่านั้น';
				break;
			}
			if ( evstar_quote_delete_counters( [ $date ] ) ) {
				evstar_quote_log( 'ล้างตัวนับวันที่ ' . $date );
			}
			$notice = 'success:ล้างตัวนับวันที่ ' . $date . ' แล้ว';
			break;

		case 'clear_previous':
			$old = array_filter( array_keys( evstar_quote_counters() ), fn( $date ) => $date !== $today );
			$n   = evstar_quote_delete_counters( $old );
			if ( $n ) {
				evstar_quote_log( 'ล้างตัวนับวันก่อนหน้า ' . $n . ' วัน' );
			}
			$notice = 'success:ล้างตัวนับวันก่อนหน้าแล้ว (' . $n . ' วัน)';
			break;

		case 'reset_today':
			if ( 'RESET' !== trim( (string) ( $_POST['confirm'] ?? '' ) ) ) {
				$notice = 'error:พิมพ์ RESET เพื่อยืนยันการรีเซ็ตตัวนับวันนี้';
				break;
			}
			if ( evstar_quote_delete_counters( [ $today ] ) ) {
				evstar_quote_log( 'รีเซ็ตตัวนับวันนี้ (' . $today . ')' );
			}
			$notice = 'success:รีเซ็ตตัวนับวันนี้แล้ว คำขอถัดไปจะเริ่มที่ 001';
			break;
	}

	wp_safe_redirect( evstar_quote_admin_url( [ 'evstar_notice' => rawurlencode( $notice ) ] ) );
	exit;
} );

function evstar_quote_admin_page(): void {
	if ( ! current_user_can( 'manage_options' ) ) {
		return;
	}
	$settings  = evstar_quote_settings();
	$counters  = evstar_quote_counters();
	$today     = evstar_quote_now()->format( 'Ymd' );
	$sa_email  = defined( 'EVSTAR_GOOGLE_SA_EMAIL' ) ? (string) EVSTAR_GOOGLE_SA_EMAIL : '';
	$log       = (array) get_option( 'evstar_quote_log', [] );
	$action    = esc_url( admin_url( 'admin-post.php' ) );

	$form_open = function ( string $do, string $extra = '' ) use ( $action ) {
		printf( '<form method="post" action="%s" %s>', $action, $extra ); // phpcs:ignore -- escaped above / static
		echo '<input type="hidden" name="action" value="evstar_quote">';
		printf( '<input type="hidden" name="do" value="%s">', esc_attr( $do ) );
		wp_nonce_field( 'evstar_quote' );
	};

	echo '<div class="wrap"><h1>ฟอร์มขอใบเสนอราคา</h1>';

	$notice = isset( $_GET['evstar_notice'] ) ? rawurldecode( (string) wp_unslash( $_GET['evstar_notice'] ) ) : ''; // phpcs:ignore
	if ( $notice && str_contains( $notice, ':' ) ) {
		[ $type, $text ] = explode( ':', $notice, 2 );
		printf( '<div class="notice notice-%s is-dismissible"><p>%s</p></div>', 'error' === $type ? 'error' : 'success', esc_html( $text ) );
	}

	echo '<p>คำขอใบเสนอราคาจากเว็บไซต์จะถูกบันทึกลง Google Sheet (แท็บ <code>Leads</code>) และส่งอีเมลแจ้งเตือนไปยังอีเมลด้านล่าง หน้านี้แก้ไขได้เฉพาะผู้ดูแลระบบ</p>';

	/* Settings */
	$form_open( 'save' );
	echo '<table class="form-table" role="presentation"><tbody>';

	echo '<tr><th scope="row"><label for="evstar-sheet-url">ลิงก์ Google Sheet</label></th><td>';
	printf( '<input id="evstar-sheet-url" name="sheet_url" type="url" class="large-text" value="%s" placeholder="https://docs.google.com/spreadsheets/d/…">', esc_attr( $settings['sheetUrl'] ) );
	if ( $settings['sheetUrl'] ) {
		printf( ' <p><a href="%s" target="_blank" rel="noopener">เปิดชีต ↗</a></p>', esc_url( $settings['sheetUrl'] ) );
	}
	echo '<p class="description">คัดลอกลิงก์จากแถบที่อยู่ของเบราว์เซอร์ขณะเปิดชีต — เว็บไซต์จะสร้างแท็บ <code>Leads</code> หัวตาราง และตัวเลือกสถานะให้อัตโนมัติเมื่อมีคำขอแรก</p>';
	if ( $sa_email ) {
		printf(
			'<p class="description"><strong>ต้องแชร์ชีตให้</strong> <code>%1$s</code> เป็น <strong>ผู้แก้ไข (Editor)</strong> <button type="button" class="button button-small" onclick="navigator.clipboard.writeText(\'%1$s\');this.textContent=\'คัดลอกแล้ว\'">คัดลอก</button> — ไม่เช่นนั้นเว็บไซต์จะบันทึกลงชีตไม่ได้ (อีเมลแจ้งเตือนยังส่งตามปกติ)</p>',
			esc_attr( $sa_email )
		);
	} else {
		echo '<p class="description" style="color:#b32d2e">ยังไม่ได้ตั้งค่า <code>EVSTAR_GOOGLE_SA_EMAIL</code> ใน wp-config.php (อีเมลของ service account ที่ต้องแชร์ชีตให้)</p>';
	}
	echo '</td></tr>';

	echo '<tr><th scope="row"><label for="evstar-notify">อีเมลแจ้งเตือน</label></th><td>';
	printf( '<textarea id="evstar-notify" name="notify_emails" rows="3" class="large-text" placeholder="sales@example.com">%s</textarea>', esc_textarea( implode( "\n", $settings['notifyTo'] ) ) );
	echo '<p class="description">บรรทัดละหนึ่งอีเมล ทุกอีเมลจะได้รับแจ้งเมื่อมีคำขอใหม่ (กด "ตอบกลับ" ในอีเมลเพื่อติดต่อลูกค้าได้โดยตรง)</p>';
	echo '</td></tr>';

	echo '</tbody></table>';
	submit_button( 'บันทึก' );
	echo '</form>';

	/* Counters */
	echo '<hr><h2>เลขอ้างอิงรายวัน</h2>';
	echo '<p>เลขอ้างอิงมีรูปแบบ <code>EVS-ปปดดวว-ลำดับ</code> เช่น <code>EVS-261209-001</code> และเริ่มที่ 001 ทุกวัน ตัวนับที่เก่ากว่า ' . (int) EVSTAR_QUOTE_KEEP_DAYS . ' วันจะถูกลบอัตโนมัติ</p>';

	if ( ! $counters ) {
		echo '<p><em>ยังไม่มีคำขอ</em></p>';
	} else {
		echo '<table class="widefat striped" style="max-width:640px"><thead><tr><th>วันที่</th><th>จำนวนคำขอ</th><th>เลขล่าสุด</th><th></th></tr></thead><tbody>';
		foreach ( $counters as $date => $count ) {
			$d     = DateTimeImmutable::createFromFormat( 'Ymd', $date, new DateTimeZone( EVSTAR_QUOTE_TZ ) );
			$label = $d ? $d->format( 'j M Y' ) : $date;
			printf(
				'<tr><td>%s%s</td><td>%d</td><td><code>%s</code></td><td>',
				esc_html( $label ),
				$date === $today ? ' <strong>(วันนี้)</strong>' : '',
				(int) $count,
				esc_html( $count ? sprintf( 'EVS-%s-%03d', substr( $date, 2 ), $count ) : '–' )
			);
			if ( $date !== $today ) {
				$form_open( 'clear_day', 'style="margin:0" onsubmit="return confirm(\'ล้างตัวนับวันที่ ' . esc_js( $label ) . '?\')"' );
				printf( '<input type="hidden" name="date" value="%s"><button class="button-link button-link-delete">ล้าง</button></form>', esc_attr( $date ) );
			}
			echo '</td></tr>';
		}
		echo '</tbody></table>';

		$form_open( 'clear_previous', 'style="margin-top:12px" onsubmit="return confirm(\'ล้างตัวนับของวันก่อนหน้าทั้งหมด (ยกเว้นวันนี้)?\')"' );
		echo '<button class="button">ล้างตัวนับวันก่อนหน้าทั้งหมด</button> <span class="description">ใช้ล้างตัวนับจากการทดสอบ ไม่กระทบเลขของวันนี้</span></form>';
	}

	echo '<h3 style="margin-top:28px">รีเซ็ตตัวนับวันนี้</h3>';
	echo '<p style="color:#b32d2e"><strong>ระวัง:</strong> หากวันนี้มีคำขอจริงแล้ว เลขอ้างอิงจะซ้ำกับที่ส่งไปแล้ว ใช้เฉพาะเมื่อวันนี้มีแต่คำขอทดสอบ</p>';
	$form_open( 'reset_today' );
	echo '<input name="confirm" type="text" placeholder="พิมพ์ RESET" autocomplete="off" style="width:140px"> <button class="button button-secondary">รีเซ็ตตัวนับวันนี้</button></form>';

	if ( $log ) {
		echo '<hr><h2>ประวัติการเปลี่ยนแปลง</h2><ul>';
		foreach ( array_slice( $log, 0, 10 ) as $entry ) {
			printf( '<li>%s · %s · %s</li>', esc_html( $entry['time'] ?? '' ), esc_html( $entry['user'] ?? '' ), esc_html( $entry['action'] ?? '' ) );
		}
		echo '</ul>';
	}

	echo '</div>';
}

/* --- Upgrade from v0.2.0 (leads stored in WordPress) -------------------- */

add_action( 'admin_init', function () {
	if ( get_option( 'evstar_quote_version' ) === EVSTAR_CORE_VERSION ) {
		return;
	}

	// Remove the old lead post type's data, role, caps and counters.
	$old = get_posts( [ 'post_type' => 'quote_request', 'post_status' => [ 'any', 'trash' ], 'posts_per_page' => -1, 'fields' => 'ids' ] );
	foreach ( $old as $id ) {
		wp_delete_post( $id, true );
	}
	remove_role( 'evstar_sales' );
	$caps = [ 'edit_leads', 'edit_others_leads', 'edit_published_leads', 'edit_private_leads', 'publish_leads', 'read_private_leads', 'delete_leads', 'delete_others_leads', 'delete_published_leads', 'delete_private_leads', 'export_leads' ];
	foreach ( [ 'administrator', 'editor' ] as $role_name ) {
		$role = get_role( $role_name );
		if ( $role ) {
			foreach ( $caps as $cap ) {
				$role->remove_cap( $cap );
			}
		}
	}
	global $wpdb;
	$wpdb->query( $wpdb->prepare( "DELETE FROM {$wpdb->options} WHERE option_name LIKE %s", $wpdb->esc_like( 'evstar_lead_seq_' ) . '%' ) );
	delete_option( 'evstar_leads_version' );
	delete_transient( 'evstar_lead_new_count' );
	wp_clear_scheduled_hook( 'evstar_lead_cleanup' );

	update_option( 'evstar_quote_version', EVSTAR_CORE_VERSION, false );
} );

/* --- Setup warnings ----------------------------------------------------- */

add_action( 'admin_notices', function () {
	if ( ! current_user_can( 'manage_options' ) ) {
		return;
	}
	$missing = [];
	if ( ! defined( 'EVSTAR_LEAD_SECRET' ) || strlen( (string) EVSTAR_LEAD_SECRET ) < 16 ) {
		$missing[] = '<code>EVSTAR_LEAD_SECRET</code> ใน wp-config.php';
	}
	$settings = evstar_quote_settings();
	if ( ! $settings['sheetId'] || ! $settings['notifyTo'] ) {
		$missing[] = sprintf( 'ลิงก์ Google Sheet และอีเมลแจ้งเตือนใน <a href="%s">ฟอร์มขอใบเสนอราคา</a>', esc_url( evstar_quote_admin_url() ) );
	}
	if ( $missing ) {
		echo '<div class="notice notice-warning"><p><strong>EVSTAR Core:</strong> แบบฟอร์มขอใบเสนอราคายังตั้งค่าไม่ครบ — ' . implode( ' และ ', $missing ) . '</p></div>'; // phpcs:ignore -- static + escaped
	}
} );
