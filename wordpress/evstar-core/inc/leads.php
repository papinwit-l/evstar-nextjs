<?php
/**
 * Quote requests (leads) from the Next.js quote form.
 *
 *   Next.js server action
 *     POST /wp-json/evstar/v1/quote
 *     x-evstar-lead-secret: {EVSTAR_LEAD_SECRET}
 *     { name, phone, email, ... , consent: true, ip }
 *   → private post type `quote_request`, reference EVS-YYYY-NNNN
 *   ← { id, reference, adminUrl, notify }
 *
 * Leads are never public: the post type is not in REST, GraphQL, search or
 * the front end. Staff see them in wp-admin → คำขอใบเสนอราคา.
 *
 * wp-config.php:
 *   define( 'EVSTAR_LEAD_SECRET', '<long random string>' );  // required, same as LEAD_SECRET in Next.js
 *   define( 'EVSTAR_LEAD_RETENTION_DAYS', 730 );             // optional: delete leads older than this (PDPA)
 *   define( 'EVSTAR_LEAD_NOTIFY_DAILY_CAP', 30 );            // optional: stop email notifications after N leads/day
 *
 * Roles:
 *   - administrator, editor: everything, incl. delete and CSV export
 *   - ฝ่ายขาย (evstar_sales): read leads, change status and notes; nothing else in wp-admin
 */

defined( 'ABSPATH' ) || exit;

const EVSTAR_LEAD_TYPE = 'quote_request';

/** Submissions allowed per visitor IP per 10 minutes. */
const EVSTAR_LEAD_RATE_MAX = 5;

/* --- Definitions -------------------------------------------------------- */

/** @return array<string,string> status => label */
function evstar_lead_statuses(): array {
	return [
		'new'       => 'ใหม่',
		'contacted' => 'ติดต่อแล้ว',
		'quoted'    => 'เสนอราคาแล้ว',
		'won'       => 'ปิดการขาย',
		'lost'      => 'ไม่สนใจ',
	];
}

/**
 * Lead fields: key => [label, max length]. Stored as `_evstar_<key>` meta.
 * Choice fields store the label shown to the visitor (so old leads still read
 * correctly after the options change) plus the code in `_evstar_<key>_code`.
 */
function evstar_lead_fields(): array {
	return [
		'name'          => [ 'ชื่อผู้ติดต่อ', 100 ],
		'phone'         => [ 'เบอร์โทร', 30 ],
		'email'         => [ 'อีเมล', 254 ],
		'line_id'       => [ 'LINE ID', 60 ],
		'area'          => [ 'พื้นที่ติดตั้ง', 200 ],
		'intent'        => [ 'ประเภทคำขอ', 100 ],
		'property_type' => [ 'สถานที่ติดตั้ง', 100 ],
		'meter_size'    => [ 'ขนาดมิเตอร์', 100 ],
		'model'         => [ 'รุ่นที่สนใจ', 200 ],
		'note'          => [ 'รายละเอียดเพิ่มเติม', 3000 ],
	];
}

/** JSON key from Next.js => [field key, JSON key of its code or null]. */
function evstar_lead_payload_map(): array {
	return [
		'name'              => [ 'name', null ],
		'phone'             => [ 'phone', null ],
		'email'             => [ 'email', null ],
		'lineId'            => [ 'line_id', null ],
		'area'              => [ 'area', null ],
		'intentLabel'       => [ 'intent', 'intent' ],
		'propertyTypeLabel' => [ 'property_type', 'propertyType' ],
		'meterSizeLabel'    => [ 'meter_size', 'meterSize' ],
		'modelLabel'        => [ 'model', 'model' ],
		'note'              => [ 'note', null ],
	];
}

function evstar_lead_meta( int $post_id, string $key ): string {
	return (string) get_post_meta( $post_id, '_evstar_' . $key, true );
}

/* --- Post type and roles ------------------------------------------------ */

add_action( 'init', 'evstar_register_lead_post_type' );

function evstar_register_lead_post_type(): void {
	register_post_type( EVSTAR_LEAD_TYPE, [
		'labels'              => [
			'name'               => 'คำขอใบเสนอราคา',
			'singular_name'      => 'คำขอใบเสนอราคา',
			'menu_name'          => 'คำขอใบเสนอราคา',
			'all_items'          => 'คำขอทั้งหมด',
			'edit_item'          => 'รายละเอียดคำขอ',
			'search_items'       => 'ค้นหาคำขอ',
			'not_found'          => 'ยังไม่มีคำขอ',
			'not_found_in_trash' => 'ไม่มีคำขอในถังขยะ',
		],
		'public'              => false,
		'publicly_queryable'  => false,
		'exclude_from_search' => true,
		'show_ui'             => true,
		'show_in_menu'        => true,
		'show_in_admin_bar'   => false,
		'show_in_nav_menus'   => false,
		'show_in_rest'        => false,
		'show_in_graphql'     => false,
		'query_var'           => false,
		'rewrite'             => false,
		'has_archive'         => false,
		'menu_icon'           => 'dashicons-email-alt',
		'menu_position'       => 4,
		'supports'            => false, // no title/editor: the details are read-only meta
		'capability_type'     => [ 'lead', 'leads' ],
		'map_meta_cap'        => true,
		'capabilities'        => [ 'create_posts' => 'do_not_allow' ], // leads only come from the website
	] );
}

function evstar_lead_setup_roles(): void {
	$all = [
		'edit_leads', 'edit_others_leads', 'edit_published_leads', 'edit_private_leads',
		'publish_leads', 'read_private_leads',
		'delete_leads', 'delete_others_leads', 'delete_published_leads', 'delete_private_leads',
		'export_leads',
	];
	foreach ( [ 'administrator', 'editor' ] as $role_name ) {
		$role = get_role( $role_name );
		if ( $role ) {
			foreach ( $all as $cap ) {
				$role->add_cap( $cap );
			}
		}
	}

	// Recreated so capability changes in new plugin versions apply.
	remove_role( 'evstar_sales' );
	add_role( 'evstar_sales', 'ฝ่ายขาย', [
		'read'                 => true,
		'edit_leads'           => true,
		'edit_others_leads'    => true,
		'edit_published_leads' => true,
		'read_private_leads'   => true,
	] );
}

add_action( 'admin_init', function () {
	if ( get_option( 'evstar_leads_version' ) !== EVSTAR_CORE_VERSION ) {
		evstar_lead_setup_roles();
		update_option( 'evstar_leads_version', EVSTAR_CORE_VERSION, false );
	}
} );

/** Leads stay "publish" (the internal status is meta), also after restoring from the trash. */
add_filter( 'wp_insert_post_data', function ( array $data ) {
	if ( EVSTAR_LEAD_TYPE === $data['post_type'] && 'trash' !== $data['post_status'] ) {
		$data['post_status'] = 'publish';
	}
	return $data;
} );

add_filter( 'wp_untrash_post_status', function ( string $status, int $post_id ) {
	return EVSTAR_LEAD_TYPE === get_post_type( $post_id ) ? 'publish' : $status;
}, 10, 2 );

/* --- REST endpoint (called by Next.js only) ---------------------------- */

add_action( 'rest_api_init', function () {
	register_rest_route( 'evstar/v1', '/quote', [
		'methods'             => 'POST',
		'callback'            => 'evstar_lead_rest_create',
		'permission_callback' => 'evstar_lead_rest_permission',
	] );
} );

function evstar_lead_rest_permission( WP_REST_Request $request ) {
	if ( ! defined( 'EVSTAR_LEAD_SECRET' ) || strlen( (string) EVSTAR_LEAD_SECRET ) < 16 ) {
		return new WP_Error( 'evstar_not_configured', 'Lead endpoint is not configured', [ 'status' => 503 ] );
	}
	$given = (string) $request->get_header( 'x-evstar-lead-secret' );
	if ( ! hash_equals( (string) EVSTAR_LEAD_SECRET, $given ) ) {
		return new WP_Error( 'evstar_forbidden', 'Forbidden', [ 'status' => 401 ] );
	}
	return true;
}

function evstar_lead_rest_create( WP_REST_Request $request ) {
	$params = $request->get_json_params();
	if ( ! is_array( $params ) ) {
		return new WP_Error( 'evstar_invalid', 'Invalid JSON', [ 'status' => 400 ] );
	}

	$fields = evstar_lead_fields();
	$values = [];
	$codes  = [];
	foreach ( evstar_lead_payload_map() as $json_key => [ $field, $code_key ] ) {
		$raw = (string) ( $params[ $json_key ] ?? '' );
		$max = $fields[ $field ][1];
		$values[ $field ] = 'note' === $field
			? mb_substr( sanitize_textarea_field( $raw ), 0, $max )
			: mb_substr( sanitize_text_field( $raw ), 0, $max );
		if ( $code_key ) {
			$codes[ $field ] = sanitize_key( (string) ( $params[ $code_key ] ?? '' ) );
		}
	}
	$values['email'] = sanitize_email( $values['email'] );

	if ( '' === $values['name'] || '' === $values['phone'] || ! is_email( $values['email'] ) || empty( $params['consent'] ) ) {
		return new WP_Error( 'evstar_invalid', 'Missing required fields', [ 'status' => 400 ] );
	}

	// Rate limit per visitor. Requests all come from Vercel, so Next.js passes
	// the visitor's IP; only a salted hash is kept, in a 10-minute transient.
	$ip = (string) ( $params['ip'] ?? '' );
	if ( '' !== $ip ) {
		$key   = 'evstar_lead_rl_' . md5( $ip . wp_salt( 'nonce' ) );
		$count = (int) get_transient( $key );
		if ( $count >= EVSTAR_LEAD_RATE_MAX ) {
			return new WP_Error( 'evstar_rate_limited', 'Too many requests', [ 'status' => 429 ] );
		}
		set_transient( $key, $count + 1, 10 * MINUTE_IN_SECONDS );
	}

	$reference = evstar_lead_next_reference();

	$post_id = wp_insert_post( [
		'post_type'    => EVSTAR_LEAD_TYPE,
		'post_status'  => 'publish',
		'post_title'   => $reference . ' · ' . $values['name'],
		// Not shown anywhere; makes the admin search find leads by phone, email, area…
		'post_content' => implode( "\n", array_filter( array_merge( [ $reference ], $values ) ) ),
		'post_author'  => 0,
	], true );

	if ( is_wp_error( $post_id ) ) {
		return new WP_Error( 'evstar_save_failed', $post_id->get_error_message(), [ 'status' => 500 ] );
	}

	foreach ( $values as $field => $value ) {
		update_post_meta( $post_id, '_evstar_' . $field, $value );
	}
	foreach ( $codes as $field => $code ) {
		update_post_meta( $post_id, '_evstar_' . $field . '_code', $code );
	}
	update_post_meta( $post_id, '_evstar_reference', $reference );
	update_post_meta( $post_id, '_evstar_status', 'new' );
	update_post_meta( $post_id, '_evstar_notes', '' );

	// PDPA: when consent was given, and which version of the policy was live.
	update_post_meta( $post_id, '_evstar_consent_at', wp_date( 'Y-m-d H:i:s' ) );
	$policy_id = evstar_page_id( 'privacy-policy' );
	if ( $policy_id ) {
		update_post_meta( $post_id, '_evstar_policy_version', (string) get_post_modified_time( 'Y-m-d H:i', false, $policy_id ) );
	}

	delete_transient( 'evstar_lead_new_count' );

	return new WP_REST_Response( [
		'id'        => $post_id,
		'reference' => $reference,
		'adminUrl'  => admin_url( 'post.php?post=' . $post_id . '&action=edit' ),
		'notify'    => evstar_lead_count_today() <= evstar_lead_notify_cap(),
	], 201 );
}

/** EVS-2026-0001, EVS-2026-0002 … — numbering restarts each year. Atomic, so two leads never share a number. */
function evstar_lead_next_reference(): string {
	global $wpdb;

	$year   = wp_date( 'Y' );
	$option = 'evstar_lead_seq_' . $year;
	add_option( $option, '0', '', false ); // no-op when it exists

	$wpdb->query( $wpdb->prepare(
		"UPDATE {$wpdb->options} SET option_value = LAST_INSERT_ID(option_value + 1) WHERE option_name = %s",
		$option
	) );
	$number = (int) $wpdb->get_var( 'SELECT LAST_INSERT_ID()' );
	wp_cache_delete( $option, 'options' );

	return sprintf( 'EVS-%s-%04d', $year, $number );
}

function evstar_lead_count_today(): int {
	$query = new WP_Query( [
		'post_type'      => EVSTAR_LEAD_TYPE,
		'post_status'    => 'any',
		'fields'         => 'ids',
		'posts_per_page' => 1,
		'date_query'     => [ [ 'after' => wp_date( 'Y-m-d 00:00:00' ), 'inclusive' => true ] ],
	] );
	return (int) $query->found_posts;
}

function evstar_lead_notify_cap(): int {
	return defined( 'EVSTAR_LEAD_NOTIFY_DAILY_CAP' ) ? max( 1, (int) EVSTAR_LEAD_NOTIFY_DAILY_CAP ) : 30;
}

/* --- Admin: list ------------------------------------------------------- */

add_filter( 'manage_' . EVSTAR_LEAD_TYPE . '_posts_columns', function () {
	return [
		'cb'              => '<input type="checkbox" />',
		'evstar_ref'      => 'เลขที่',
		'evstar_name'     => 'ชื่อ',
		'evstar_phone'    => 'เบอร์โทร',
		'evstar_email'    => 'อีเมล',
		'evstar_interest' => 'สนใจ',
		'evstar_area'     => 'พื้นที่',
		'evstar_status'   => 'สถานะ',
		'date'            => 'วันที่',
	];
} );

add_action( 'manage_' . EVSTAR_LEAD_TYPE . '_posts_custom_column', function ( string $column, int $post_id ) {
	switch ( $column ) {
		case 'evstar_ref':
			printf(
				'<strong><a class="row-title" href="%s">%s</a></strong>',
				esc_url( (string) get_edit_post_link( $post_id ) ),
				esc_html( evstar_lead_meta( $post_id, 'reference' ) ?: '#' . $post_id )
			);
			break;
		case 'evstar_name':
			echo esc_html( evstar_lead_meta( $post_id, 'name' ) );
			break;
		case 'evstar_phone':
			$phone = evstar_lead_meta( $post_id, 'phone' );
			printf( '<a href="%s">%s</a>', esc_url( evstar_lead_tel( $phone ), [ 'tel' ] ), esc_html( $phone ) );
			break;
		case 'evstar_email':
			$email = evstar_lead_meta( $post_id, 'email' );
			printf( '<a href="%s">%s</a>', esc_url( 'mailto:' . $email, [ 'mailto' ] ), esc_html( $email ) );
			break;
		case 'evstar_interest':
			echo esc_html( evstar_lead_meta( $post_id, 'model' ) ?: evstar_lead_meta( $post_id, 'property_type' ) );
			break;
		case 'evstar_area':
			echo esc_html( evstar_lead_meta( $post_id, 'area' ) );
			break;
		case 'evstar_status':
			echo evstar_lead_status_badge( evstar_lead_meta( $post_id, 'status' ) ); // phpcs:ignore -- escaped inside
			break;
	}
}, 10, 2 );

add_filter( 'list_table_primary_column', function ( string $column, string $screen ) {
	return 'edit-' . EVSTAR_LEAD_TYPE === $screen ? 'evstar_ref' : $column;
}, 10, 2 );

/** No quick edit (it would expose title/status), only open and trash. */
add_filter( 'post_row_actions', function ( array $actions, WP_Post $post ) {
	if ( EVSTAR_LEAD_TYPE === $post->post_type ) {
		unset( $actions['inline hide-if-no-js'], $actions['view'] );
		if ( isset( $actions['edit'] ) ) {
			$actions['edit'] = sprintf( '<a href="%s">เปิดดู</a>', esc_url( (string) get_edit_post_link( $post->ID ) ) );
		}
	}
	return $actions;
}, 10, 2 );

add_filter( 'bulk_actions-edit-' . EVSTAR_LEAD_TYPE, function ( array $actions ) {
	unset( $actions['edit'] );
	return $actions;
} );

/** "All | Published" means nothing here. */
add_filter( 'views_edit-' . EVSTAR_LEAD_TYPE, function ( array $views ) {
	unset( $views['publish'] );
	return $views;
} );

/** Status filter + CSV export button, next to WordPress's month filter. */
add_action( 'restrict_manage_posts', function ( string $post_type, string $which ) {
	if ( EVSTAR_LEAD_TYPE !== $post_type || 'top' !== $which ) {
		return;
	}
	$current = sanitize_key( $_GET['evstar_status'] ?? '' ); // phpcs:ignore WordPress.Security.NonceVerification
	echo '<select name="evstar_status"><option value="">ทุกสถานะ</option>';
	foreach ( evstar_lead_statuses() as $value => $label ) {
		printf( '<option value="%s"%s>%s</option>', esc_attr( $value ), selected( $current, $value, false ), esc_html( $label ) );
	}
	echo '</select>';

	if ( current_user_can( 'export_leads' ) ) {
		wp_nonce_field( 'evstar_export_leads', 'evstar_export_nonce', false );
		echo '<button type="submit" name="evstar_export" value="1" class="button" style="margin-left:6px">Export CSV</button>';
	}
}, 10, 2 );

add_action( 'pre_get_posts', function ( WP_Query $query ) {
	if ( ! is_admin() || ! $query->is_main_query() || EVSTAR_LEAD_TYPE !== $query->get( 'post_type' ) ) {
		return;
	}
	$status = sanitize_key( $_GET['evstar_status'] ?? '' ); // phpcs:ignore WordPress.Security.NonceVerification
	if ( $status && isset( evstar_lead_statuses()[ $status ] ) ) {
		$query->set( 'meta_query', [ [ 'key' => '_evstar_status', 'value' => $status ] ] );
	}
} );

/** Number of new leads next to the menu item. */
add_action( 'admin_menu', function () {
	global $menu;
	if ( ! current_user_can( 'edit_leads' ) || ! is_array( $menu ) ) {
		return;
	}
	$count = get_transient( 'evstar_lead_new_count' );
	if ( false === $count ) {
		$query = new WP_Query( [
			'post_type'      => EVSTAR_LEAD_TYPE,
			'post_status'    => 'publish',
			'fields'         => 'ids',
			'posts_per_page' => 1,
			'meta_query'     => [ [ 'key' => '_evstar_status', 'value' => 'new' ] ],
		] );
		$count = (int) $query->found_posts;
		set_transient( 'evstar_lead_new_count', $count, 5 * MINUTE_IN_SECONDS );
	}
	if ( ! $count ) {
		return;
	}
	foreach ( $menu as $index => $item ) {
		if ( 'edit.php?post_type=' . EVSTAR_LEAD_TYPE === ( $item[2] ?? '' ) ) {
			$menu[ $index ][0] .= sprintf( ' <span class="awaiting-mod"><span class="pending-count">%d</span></span>', (int) $count );
			break;
		}
	}
}, 99 );

/* --- Admin: detail screen ---------------------------------------------- */

add_action( 'add_meta_boxes_' . EVSTAR_LEAD_TYPE, function ( WP_Post $post ) {
	remove_meta_box( 'slugdiv', EVSTAR_LEAD_TYPE, 'normal' );
	add_meta_box( 'evstar_lead_details', 'ข้อมูลจากแบบฟอร์ม · ' . ( evstar_lead_meta( $post->ID, 'reference' ) ?: '#' . $post->ID ), 'evstar_lead_details_box', EVSTAR_LEAD_TYPE, 'normal', 'high' );
	add_meta_box( 'evstar_lead_notes', 'บันทึกภายใน', 'evstar_lead_notes_box', EVSTAR_LEAD_TYPE, 'normal', 'default' );
	add_meta_box( 'evstar_lead_status', 'สถานะ', 'evstar_lead_status_box', EVSTAR_LEAD_TYPE, 'side', 'high' );
} );

function evstar_lead_details_box( WP_Post $post ): void {
	echo '<table class="widefat striped evstar-lead-table"><tbody>';
	printf( '<tr><th>ได้รับเมื่อ</th><td>%s</td></tr>', esc_html( get_the_date( 'j M Y H:i', $post ) ) );

	foreach ( evstar_lead_fields() as $field => [ $label ] ) {
		$value = evstar_lead_meta( $post->ID, $field );
		if ( 'phone' === $field ) {
			$cell = sprintf( '<a href="%s" class="evstar-big">%s</a> %s', esc_url( evstar_lead_tel( $value ), [ 'tel' ] ), esc_html( $value ), evstar_lead_copy_button( $value ) );
		} elseif ( 'email' === $field ) {
			$cell = sprintf( '<a href="%s">%s</a> %s', esc_url( 'mailto:' . $value, [ 'mailto' ] ), esc_html( $value ), evstar_lead_copy_button( $value ) );
		} elseif ( 'note' === $field ) {
			$cell = '' === $value ? '–' : nl2br( esc_html( $value ) );
		} else {
			$cell = '' === $value ? '–' : esc_html( $value );
		}
		printf( '<tr><th>%s</th><td>%s</td></tr>', esc_html( $label ), $cell ); // phpcs:ignore -- built from escaped parts
	}

	$consent = evstar_lead_meta( $post->ID, 'consent_at' );
	$policy  = evstar_lead_meta( $post->ID, 'policy_version' );
	printf(
		'<tr><th>ความยินยอม (PDPA)</th><td>ยินยอมเมื่อ %s%s</td></tr>',
		esc_html( $consent ?: '–' ),
		$policy ? esc_html( ' · นโยบายฉบับแก้ไขล่าสุด ' . $policy ) : ''
	);
	echo '</tbody></table>';
	echo '<p class="description">ข้อมูลจากลูกค้าแก้ไขไม่ได้ เพื่อเก็บไว้ตามที่ส่งมาจริง</p>';
}

function evstar_lead_notes_box( WP_Post $post ): void {
	printf(
		'<textarea name="evstar_notes" rows="6" style="width:100%%" placeholder="เช่น โทรแล้ว 9 ธ.ค. ลูกค้าขอราคา AC006 x2">%s</textarea>',
		esc_textarea( evstar_lead_meta( $post->ID, 'notes' ) )
	);
}

function evstar_lead_status_box( WP_Post $post ): void {
	wp_nonce_field( 'evstar_lead_save', 'evstar_lead_nonce' );
	$current = evstar_lead_meta( $post->ID, 'status' ) ?: 'new';
	echo '<select name="evstar_status" style="width:100%">';
	foreach ( evstar_lead_statuses() as $value => $label ) {
		printf( '<option value="%s"%s>%s</option>', esc_attr( $value ), selected( $current, $value, false ), esc_html( $label ) );
	}
	echo '</select>';
	echo '<p class="description">กด "อัปเดต" ด้านบนเพื่อบันทึกสถานะและบันทึกภายใน</p>';
}

add_action( 'save_post_' . EVSTAR_LEAD_TYPE, function ( int $post_id ) {
	if ( ! isset( $_POST['evstar_lead_nonce'] ) || ! wp_verify_nonce( sanitize_key( $_POST['evstar_lead_nonce'] ), 'evstar_lead_save' ) ) {
		return; // also skips leads created through the REST endpoint
	}
	if ( wp_is_post_autosave( $post_id ) || ! current_user_can( 'edit_post', $post_id ) ) {
		return;
	}
	$status = sanitize_key( $_POST['evstar_status'] ?? '' );
	if ( isset( evstar_lead_statuses()[ $status ] ) ) {
		update_post_meta( $post_id, '_evstar_status', $status );
	}
	if ( isset( $_POST['evstar_notes'] ) ) {
		update_post_meta( $post_id, '_evstar_notes', sanitize_textarea_field( wp_unslash( $_POST['evstar_notes'] ) ) );
	}
	delete_transient( 'evstar_lead_new_count' );
} );

add_action( 'trashed_post', 'evstar_lead_clear_count' );
add_action( 'untrashed_post', 'evstar_lead_clear_count' );
add_action( 'deleted_post', 'evstar_lead_clear_count' );

function evstar_lead_clear_count( int $post_id ): void {
	if ( EVSTAR_LEAD_TYPE === get_post_type( $post_id ) || ! get_post( $post_id ) ) {
		delete_transient( 'evstar_lead_new_count' );
	}
}

/** Hide the parts of the Publish box that make no sense for a lead. */
add_action( 'admin_head', function () {
	$screen = get_current_screen();
	if ( ! $screen || EVSTAR_LEAD_TYPE !== $screen->post_type ) {
		return;
	}
	echo '<style>
		.post-type-quote_request #minor-publishing,
		.post-type-quote_request .page-title-action { display: none; }
		.evstar-lead-table th { width: 170px; font-weight: 600; }
		.evstar-lead-table td, .evstar-lead-table th { padding: 10px 12px; vertical-align: top; }
		.evstar-big { font-size: 1.15em; font-weight: 600; }
		.evstar-badge { display: inline-block; padding: 2px 10px; border-radius: 999px; font-size: 12px; line-height: 1.7; white-space: nowrap; }
		.evstar-badge--new { background: #FCEFCB; color: #6B4A00; font-weight: 600; }
		.evstar-badge--contacted { background: #E5EEF9; color: #1D4E89; }
		.evstar-badge--quoted { background: #EEE6F8; color: #5B3A8C; }
		.evstar-badge--won { background: #E3F4E8; color: #1E6B39; }
		.evstar-badge--lost { background: #EEEEEE; color: #555; }
		.evstar-copy { margin-left: 6px !important; vertical-align: middle; }
	</style>';
	echo '<script>
		document.addEventListener("click", function (e) {
			var b = e.target.closest(".evstar-copy");
			if (!b) return;
			e.preventDefault();
			navigator.clipboard.writeText(b.dataset.copy).then(function () {
				var t = b.textContent; b.textContent = "คัดลอกแล้ว";
				setTimeout(function () { b.textContent = t; }, 1500);
			});
		});
	</script>';
} );

function evstar_lead_status_badge( string $status ): string {
	$statuses = evstar_lead_statuses();
	$status   = isset( $statuses[ $status ] ) ? $status : 'new';
	return sprintf( '<span class="evstar-badge evstar-badge--%s">%s</span>', esc_attr( $status ), esc_html( $statuses[ $status ] ) );
}

function evstar_lead_copy_button( string $value ): string {
	return '' === $value ? '' : sprintf( '<button type="button" class="button button-small evstar-copy" data-copy="%s">คัดลอก</button>', esc_attr( $value ) );
}

/** "081-234-5678" → "tel:+66812345678" */
function evstar_lead_tel( string $phone ): string {
	$digits = preg_replace( '/[^\d+]/', '', $phone );
	if ( str_starts_with( $digits, '0' ) ) {
		$digits = '+66' . substr( $digits, 1 );
	}
	return 'tel:' . $digits;
}

/* --- CSV export -------------------------------------------------------- */

add_action( 'load-edit.php', function () {
	if ( empty( $_GET['evstar_export'] ) || EVSTAR_LEAD_TYPE !== ( $_GET['post_type'] ?? '' ) ) {
		return;
	}
	if ( ! current_user_can( 'export_leads' ) ) {
		wp_die( 'ไม่มีสิทธิ์ส่งออกข้อมูล', 403 );
	}
	check_admin_referer( 'evstar_export_leads', 'evstar_export_nonce' );

	// Same filters as the list: month, status, search.
	$args = [
		'post_type'      => EVSTAR_LEAD_TYPE,
		'post_status'    => 'publish',
		'posts_per_page' => -1,
		'orderby'        => 'date',
		'order'          => 'DESC',
		'no_found_rows'  => true,
	];
	$month = preg_replace( '/\D/', '', (string) ( $_GET['m'] ?? '' ) );
	if ( 6 === strlen( $month ) ) {
		$args['m'] = $month;
	}
	$status = sanitize_key( $_GET['evstar_status'] ?? '' );
	if ( $status && isset( evstar_lead_statuses()[ $status ] ) ) {
		$args['meta_query'] = [ [ 'key' => '_evstar_status', 'value' => $status ] ];
	}
	$search = sanitize_text_field( wp_unslash( $_GET['s'] ?? '' ) );
	if ( '' !== $search ) {
		$args['s'] = $search;
	}

	$posts    = get_posts( $args );
	$statuses = evstar_lead_statuses();
	$fields   = evstar_lead_fields();

	nocache_headers();
	header( 'Content-Type: text/csv; charset=utf-8' );
	header( 'Content-Disposition: attachment; filename="evstar-leads-' . wp_date( 'Ymd-His' ) . '.csv"' );

	$out = fopen( 'php://output', 'w' );
	fwrite( $out, "\xEF\xBB\xBF" ); // BOM: Excel on Windows reads the file as UTF-8, so Thai shows correctly

	$header = [ 'เลขที่', 'วันที่', 'สถานะ' ];
	foreach ( $fields as [ $label ] ) {
		$header[] = $label;
	}
	$header[] = 'บันทึกภายใน';
	$header[] = 'ยินยอม (PDPA) เมื่อ';
	fputcsv( $out, $header );

	foreach ( $posts as $post ) {
		$status = evstar_lead_meta( $post->ID, 'status' );
		$row    = [
			evstar_lead_meta( $post->ID, 'reference' ),
			get_the_date( 'Y-m-d H:i', $post ),
			$statuses[ $status ] ?? $status,
		];
		foreach ( array_keys( $fields ) as $field ) {
			$value = evstar_lead_meta( $post->ID, $field );
			// Phone as text, or Excel drops the leading 0.
			$row[] = 'phone' === $field && '' !== $value ? '="' . str_replace( '"', '', $value ) . '"' : evstar_csv_safe( $value );
		}
		$row[] = evstar_csv_safe( evstar_lead_meta( $post->ID, 'notes' ) );
		$row[] = evstar_lead_meta( $post->ID, 'consent_at' );
		fputcsv( $out, $row );
	}

	fclose( $out );
	exit;
} );

/** Text typed by visitors must not run as a spreadsheet formula. */
function evstar_csv_safe( string $value ): string {
	return '' !== $value && in_array( $value[0], [ '=', '+', '-', '@', "\t", "\r" ], true ) ? "'" . $value : $value;
}

/* --- ฝ่ายขาย: land on the leads, no dashboard --------------------------- */

add_filter( 'login_redirect', function ( $redirect, $requested, $user ) {
	if ( $user instanceof WP_User && in_array( 'evstar_sales', (array) $user->roles, true ) ) {
		return admin_url( 'edit.php?post_type=' . EVSTAR_LEAD_TYPE );
	}
	return $redirect;
}, 10, 3 );

add_action( 'admin_menu', function () {
	if ( current_user_can( 'edit_leads' ) && ! current_user_can( 'edit_posts' ) ) {
		remove_menu_page( 'index.php' );
	}
}, 99 );

add_action( 'load-index.php', function () {
	if ( current_user_can( 'edit_leads' ) && ! current_user_can( 'edit_posts' ) ) {
		wp_safe_redirect( admin_url( 'edit.php?post_type=' . EVSTAR_LEAD_TYPE ) );
		exit;
	}
} );

/* --- Retention (PDPA) -------------------------------------------------- */

add_action( 'init', function () {
	$enabled = defined( 'EVSTAR_LEAD_RETENTION_DAYS' ) && (int) EVSTAR_LEAD_RETENTION_DAYS > 0;
	$next    = wp_next_scheduled( 'evstar_lead_cleanup' );
	if ( $enabled && ! $next ) {
		wp_schedule_event( time() + HOUR_IN_SECONDS, 'daily', 'evstar_lead_cleanup' );
	} elseif ( ! $enabled && $next ) {
		wp_unschedule_event( $next, 'evstar_lead_cleanup' );
	}
} );

add_action( 'evstar_lead_cleanup', function () {
	if ( ! defined( 'EVSTAR_LEAD_RETENTION_DAYS' ) || (int) EVSTAR_LEAD_RETENTION_DAYS <= 0 ) {
		return;
	}
	$ids = get_posts( [
		'post_type'      => EVSTAR_LEAD_TYPE,
		'post_status'    => 'any',
		'fields'         => 'ids',
		'posts_per_page' => 200,
		'no_found_rows'  => true,
		'date_query'     => [ [ 'before' => (int) EVSTAR_LEAD_RETENTION_DAYS . ' days ago' ] ],
	] );
	foreach ( $ids as $id ) {
		wp_delete_post( $id, true );
	}
} );

/* --- Setup warning ----------------------------------------------------- */

add_action( 'admin_notices', function () {
	if ( current_user_can( 'manage_options' ) && ( ! defined( 'EVSTAR_LEAD_SECRET' ) || strlen( (string) EVSTAR_LEAD_SECRET ) < 16 ) ) {
		echo '<div class="notice notice-warning"><p><strong>EVSTAR Core:</strong> ยังไม่ได้ตั้งค่า <code>EVSTAR_LEAD_SECRET</code> ใน wp-config.php — แบบฟอร์มขอใบเสนอราคาจะยังบันทึกลงระบบไม่ได้</p></div>';
	}
} );
